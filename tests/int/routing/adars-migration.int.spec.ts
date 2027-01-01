import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20261227_013500_adars'
import * as namedRecords from '@/migrations/20270101_080012_adar_named_records'
import * as otherFields from '@/migrations/20270101_091913_adar_other_fields'
import * as routeCenters from '@/migrations/20270101_120520_route_centers'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that renames the `routes` collection to `adars` (payload decision 0006), run over
 * a database with routes in it. The test database already has the new names, so `down` first puts
 * it back as it was before the migration, rows and all.
 */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const adapter = () => payload.db as unknown as PostgresAdapter
const args = () => ({ db: adapter().drizzle, payload, req: {} as PayloadRequest })

const tables = async () =>
  (
    await adapter().pool.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public' and (tablename like 'routes%' or tablename like 'adars%')
       order by tablename`,
    )
  ).rows.map((row) => row.tablename)

const count = async (table: string) =>
  Number((await adapter().pool.query(`select count(*) from "${table}"`)).rows[0].count)

const stored = async () =>
  (await payload.find({ collection: 'adars', sort: 'routeString', depth: 0, pagination: false }))
    .docs

/** Runs `down` then `up`, handing the old shape to `between`; the new names are back afterwards. */
async function migrate(between: () => Promise<void> = async () => {}) {
  // The later migrations that changed the same tables go first, and come back last.
  await routeCenters.down(args())
  await otherFields.down(args())
  await namedRecords.down(args())
  await migration.down(args())
  try {
    await between()
  } finally {
    await migration.up(args())
    await namedRecords.up(args())
    await otherFields.up(args())
    await routeCenters.up(args())
  }
}

describe('the migration from routes to adars', () => {
  it('carries every route with its departures, arrivals, classes and requirements', async () => {
    const airport = async (icao: string) =>
      (await payload.create({ collection: 'airports', data: { icao } })).id
    const [kxaa, kxbb, kxcc] = [await airport('KXAA'), await airport('KXBB'), await airport('KXCC')]
    const jets = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XJET' } }))
      .id
    const props = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XPRP' } }))
      .id
    const criteria = async (eramId: string) =>
      (await payload.create({ collection: 'nav-criteria', data: { facility: 'ZID', eramId } })).id
    const navRequirements = [
      { criteria: await criteria('RNAV-DEPARTURE'), priority: 1 },
      { criteria: await criteria('POINT-TO-POINT') },
    ]
    await payload.create({
      collection: 'adars',
      data: {
        source: 'adar',
        artcc: 'ZID',
        adarId: 'EX-ADAR-1',
        routeString: 'ADAR.ROUTE',
        departures: [kxaa, kxbb],
        arrivals: [kxcc],
        upperAltitude: 240,
        aircraftClasses: [jets, props],
        navRequirements,
        order: 10,
        faaComment: 'Example FAA comment',
        adminComment: 'Example admin note',
      } as never,
    })
    await payload.create({
      collection: 'adars',
      data: {
        artcc: 'ZID',
        routeString: 'MANUAL.ROUTE',
        departures: [kxcc],
        arrivals: [kxaa],
        order: 20,
      } as never,
    })
    await payload.create({
      collection: 'adars',
      data: {
        artcc: 'ZID',
        routeString: 'EVENT.ROUTE',
        departures: [kxbb],
        arrivals: [kxaa, kxcc],
        aircraftClasses: [props],
        event: {
          name: 'Example fly-in',
          start: '2027-06-05T17:00:00.000Z',
          end: '2027-06-05T21:00:00.000Z',
        },
      } as never,
    })
    const before = await stored()
    expect(before).toHaveLength(3)

    await migrate(async () => {
      expect(await tables()).toEqual(['routes', 'routes_nav_requirements', 'routes_rels'])
      expect(await count('routes')).toBe(3)
      // Five links on the ADAR route, two on the manual one, four on the event one.
      expect(await count('routes_rels')).toBe(11)
      expect(await count('routes_nav_requirements')).toBe(2)
    })

    expect(await tables()).toEqual([
      'adars',
      'adars_nav_requirements',
      'adars_rels',
      'adars_texts',
      'adars_transmitted_altitudes',
    ])
    expect(await stored()).toEqual(before)
    const adar = (await stored()).find((route) => route.adarId === 'EX-ADAR-1')
    expect(adar).toMatchObject({
      departures: [kxaa, kxbb],
      arrivals: [kxcc],
      aircraftClasses: [jets, props],
      navRequirements,
    })
  })

  it("carries a route's lock and the list's and a route's preferences", async () => {
    const user = await payload.create({
      collection: 'users',
      data: { email: 'editor@example.test', password: 'example-password-1', cid: '1234567' },
    })
    const airport = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
    const route = await payload.create({
      collection: 'adars',
      data: {
        artcc: 'ZID',
        routeString: 'LOCKED.ROUTE',
        departures: [airport],
        arrivals: [airport],
        order: 1,
      } as never,
    })
    await payload.create({
      collection: 'payload-locked-documents',
      data: {
        document: { relationTo: 'adars', value: route.id },
        user: { relationTo: 'users', value: user.id },
      },
    })
    const { pool } = adapter()
    const preference = (key: string) =>
      pool.query(`insert into "payload_preferences" ("id", "key", "value") values ($1, $2, $3)`, [
        crypto.randomUUID(),
        key,
        JSON.stringify({ limit: 25 }),
      ])
    await preference('collection-adars')
    await preference(`collection-adars-${route.id}`)
    await preference('collection-adrs')
    const keys = async () =>
      (await pool.query(`select "key" from "payload_preferences" order by "key"`)).rows.map(
        (row) => row.key,
      )

    await migrate(async () => {
      expect(await keys()).toEqual([
        'collection-adrs',
        'collection-routes',
        `collection-routes-${route.id}`,
      ])
      expect(
        (await pool.query(`select "routes_id" from "payload_locked_documents_rels"`)).rows.map(
          (row) => row.routes_id,
        ),
      ).toContain(route.id)
    })

    expect(await keys()).toEqual([
      'collection-adars',
      `collection-adars-${route.id}`,
      'collection-adrs',
    ])
    const locks = await payload.find({ collection: 'payload-locked-documents', depth: 0 })
    expect(locks.docs.map((lock) => lock.document)).toEqual([
      { relationTo: 'adars', value: route.id },
    ])
  })

  it('does nothing to a database with no routes in it', async () => {
    await migrate(async () => {
      expect(await count('routes')).toBe(0)
    })
    expect(await stored()).toEqual([])
  })
})
