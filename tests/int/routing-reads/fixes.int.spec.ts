import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readPublic } from '../public/helpers'
import { readRouting } from './helpers'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  await payload.create({
    collection: 'fixes',
    data: {
      fixId: 'QXNER',
      region: 'X1',
      kind: 'WAYPOINT',
      latitude: 11,
      longitude: 21,
      inArea: true,
    },
  })
  await payload.create({
    collection: 'fixes',
    data: {
      fixId: 'QXFAR',
      region: 'X2',
      kind: 'WAYPOINT',
      latitude: 40,
      longitude: 50,
      inArea: false,
    },
  })
})

const near = {
  fix: 'QXNER',
  region: 'X1',
  kind: 'WAYPOINT',
  latitude: 11,
  longitude: 21,
  inArea: true,
}
const far = {
  fix: 'QXFAR',
  region: 'X2',
  kind: 'WAYPOINT',
  latitude: 40,
  longitude: 50,
  inArea: false,
}
const release = { version: null, date: null }

describe.each([
  { path: '/routing/v1/fixes', read: readRouting },
  { path: '/public/v1/fixes', read: readPublic },
])('GET /api$path', ({ path, read }) => {
  it('serves every fix without the query', async () => {
    expect((await read(payload, path)).body).toEqual({ release, fixes: [far, near] })
  })

  it('serves only those in the area with inArea=true, in the same shape', async () => {
    const { status, body } = await read(payload, `${path}?inArea=true`)
    expect(status).toBe(200)
    expect(body).toEqual({ release, fixes: [near] })
  })

  it.each(['false', 'x', '', 'TRUE', '1'])('serves every fix with inArea=%s', async (value) => {
    const { status, body } = await read(payload, `${path}?inArea=${value}`)
    expect(status).toBe(200)
    expect(body).toEqual({ release, fixes: [far, near] })
  })
})

it('answers 401 to a guarded read of the area without the token', async () => {
  const { status, body } = await readRouting(payload, '/routing/v1/fixes?inArea=true', {
    token: null,
  })
  expect({ status, body }).toEqual({ status: 401, body: { error: 'Unauthorized' } })
})
