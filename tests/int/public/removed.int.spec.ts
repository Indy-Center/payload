import config from '@payload-config'
import { handleEndpoints } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'
import { testPayload } from '../courseware/helpers'

// Brings the database's schema up before the reads are asked for.
beforeAll(async () => {
  await testPayload()
})

// Adaptation data is served to ICT behind its token alone (payload decision 0006).
const REMOVED = [
  'routes',
  'aircraft-classes',
  'nav-criteria',
  'adrs',
  'cdrs',
  'fixes',
  'airways',
  'departure-procedures',
]

// Through Payload's own router, as a real request arrives, with no sign-in and no token.
const get = (name: string) =>
  handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api/public/v1/${name}`),
  })

describe('the routing reads, off the public API', () => {
  it.each(REMOVED)('answers 404 to /api/public/v1/%s', async (name) => {
    const response = await get(name)

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      message: `Route not found "/api/public/v1/${name}"`,
    })
  })

  it.each(['credentials', 'positions'])('still serves /api/public/v1/%s', async (name) => {
    expect((await get(name)).status).toBe(200)
  })
})
