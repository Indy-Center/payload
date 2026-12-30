import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload, TOKEN } from '../courseware/helpers'
import { makeAirport, makePage, readPilots } from './helpers'

/** Who gets the pilots reads, and the simulators (payload decision 0007). */

let payload: Payload

const OTHER_APPS = {
  ICT_API_TOKEN: 'test-ict-token',
  COMMUNITY_API_TOKEN: 'test-community-token',
  TRAINING_API_TOKEN: 'test-training-token',
}

beforeAll(async () => {
  Object.assign(process.env, OTHER_APPS)
  payload = await testPayload()
})

beforeEach(() => resetDatabase(payload))

// One test unsets it.
afterEach(() => {
  process.env.LIBRARY_API_TOKEN = TOKEN
})

const READS = [
  'airports',
  'airports/XX1',
  'airports/XX1/pages/example-page',
  'airports/XX1/pages/example-page?preview=true',
  'simulators',
]

describe('every pilots read', () => {
  beforeEach(async () => {
    const airport = await makeAirport(payload, { faa: 'XX1' })
    await makePage(payload, airport, { title: 'Example page' })
  })

  it.each(READS)('%s answers the library alone, and is never stored', async (path) => {
    for (const token of [null, '', 'wrong', ...Object.values(OTHER_APPS)]) {
      const { status, body } = await readPilots(payload, path, token)
      expect({ status, body }, String(token)).toEqual({
        status: 401,
        body: { error: 'Unauthorized' },
      })
    }

    const { status, headers } = await readPilots(payload, path)
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers nobody while the library has no token', async () => {
    delete process.env.LIBRARY_API_TOKEN
    for (const path of READS) expect((await readPilots(payload, path)).status, path).toBe(401)
  })

  it('stores no 404 either', async () => {
    for (const path of ['airports/XX9', 'airports/XX1/pages/none']) {
      const { status, headers } = await readPilots(payload, path)
      expect({ status, cache: headers.get('cache-control') }, path).toEqual({
        status: 404,
        cache: 'private, no-store',
      })
    }
  })
})

describe('GET /api/pilots/simulators', () => {
  it('lists every simulator by order then name, the retired ones included', async () => {
    const make = (slug: string, name: string, order: number, retired = false) =>
      payload.create({
        collection: 'simulators',
        data: { slug, name, shortName: slug.toUpperCase(), order, retired },
      })
    await make('ex-3', 'Example Three', 2)
    await make('ex-2', 'Example B', 1)
    await make('ex-1', 'Example A', 1, true)

    expect((await readPilots(payload, 'simulators')).body).toEqual({
      simulators: [
        { slug: 'ex-1', name: 'Example A', shortName: 'EX-1', retired: true },
        { slug: 'ex-2', name: 'Example B', shortName: 'EX-2', retired: false },
        { slug: 'ex-3', name: 'Example Three', shortName: 'EX-3', retired: false },
      ],
    })
  })
})
