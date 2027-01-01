import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_091913_adar_other_fields'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that gives a route the rest of what an ADAR holds, run over routes from before it.
 * The test database already has the new shape, so `down` first takes it away. The routes are made up.
 */

let payload: Payload
let airport: string

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  airport = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
})

const args = () => ({
  db: (payload.db as unknown as PostgresAdapter).drizzle,
  payload,
  req: {} as PayloadRequest,
})

const makeRoute = async (data: Record<string, unknown>) =>
  (
    await payload.create({
      collection: 'adars',
      data: {
        artcc: 'ZID',
        departures: [airport],
        arrivals: [airport],
        order: 1,
        ...data,
      } as never,
    })
  ).id
const routeOf = (id: string) => payload.findByID({ collection: 'adars', id, depth: 0 })

const silent = { source: 'adar', routeString: null, silentRouteString: '..QQBBB.' }

describe('the migration of the other fields of an ADAR', () => {
  it('leaves a stored route as it was, and lets one be silent', async () => {
    const id = await makeRoute({ source: 'adar', adarId: 'QDROUTE', routeString: '..QQAAA.' })
    const before = await routeOf(id)

    await migration.down(args())
    await migration.up(args())

    expect(await routeOf(id)).toEqual(before)
    const made = await makeRoute({ ...silent, adarId: 'QDSILENT' })
    expect(await routeOf(made)).toMatchObject({ routeString: null, silentRouteString: '..QQBBB.' })
  })

  it('does not go back while a route is silent, and names each', async () => {
    await makeRoute({ source: 'adar', adarId: 'QDROUTE', routeString: '..QQAAA.' })
    await makeRoute({ ...silent, adarId: 'QDSILENT2' })
    await makeRoute({ ...silent, adarId: 'QDSILENT1' })

    await expect(migration.down(args())).rejects.toThrow(
      'These routes are silent, with no route string: QDSILENT1; QDSILENT2. Nothing was changed.',
    )
  })
})
