import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_080012_adar_named_records'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that points each route's navigation requirements at the criteria the CMS holds, run
 * over rows from before it. The test database already has the new shape, so `down` first takes it
 * away. The routes are made up.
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

const adapter = () => payload.db as unknown as PostgresAdapter
const args = () => ({ db: adapter().drizzle, payload, req: {} as PayloadRequest })
const query = (text: string, values: unknown[] = []) => adapter().pool.query(text, values)

const makeCriteria = async (facility: string, eramId: string) =>
  (await payload.create({ collection: 'nav-criteria', data: { facility, eramId } })).id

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

/** A requirement as it was stored before. */
const oldRequirement = (route: string, order: number, criteria: string, priority: number | null) =>
  query(
    `insert into adars_nav_requirements (_order, _parent_id, id, criteria, priority)
     values ($1, $2, $3, $4, $5)`,
    [order, route, `row-${route}-${order}`, criteria, priority],
  )

const message = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the migration to stop')
}

const requirements = async (id: string) => {
  const { navRequirements } = await payload.findByID({ collection: 'adars', id, depth: 1 })
  return (navRequirements ?? []).map(({ criteria, priority }) => [
    (criteria as { title: string }).title,
    priority ?? null,
  ])
}

describe('the migration of the routes’ navigation requirements', () => {
  it('points each at ZID’s criteria of that name, on every kind of route', async () => {
    // ZID's first for one and last for the others, so that taking either end is wrong.
    await makeCriteria('ZID', 'RNAV-ARRIVAL')
    for (const id of ['POINT-TO-POINT', 'RNAV-ARRIVAL', 'RNAV-DEPARTURE']) {
      await makeCriteria('ZYY', id)
    }
    await makeCriteria('ZID', 'POINT-TO-POINT')
    await makeCriteria('ZID', 'RNAV-DEPARTURE')
    const adar = await makeRoute({ source: 'adar', adarId: 'QDROUTE', routeString: '..QQAAA.' })
    const manual = await makeRoute({ routeString: '..QQBBB.' })
    const event = await makeRoute({
      routeString: '..QQCCC.',
      order: null,
      event: {
        name: 'Example fly-in',
        start: '2027-06-05T17:00:00.000Z',
        end: '2027-06-05T21:00:00.000Z',
      },
    })
    await migration.down(args())
    try {
      await oldRequirement(adar, 1, 'rnav-departure', 4)
      await oldRequirement(adar, 2, 'rnav-arrival', null)
      await oldRequirement(manual, 1, 'point-to-point', null)
      await oldRequirement(event, 1, 'rnav-arrival', 2)
    } finally {
      await migration.up(args())
    }

    expect(await requirements(adar)).toEqual([
      ['ZID RNAV-DEPARTURE', 4],
      ['ZID RNAV-ARRIVAL', null],
    ])
    expect(await requirements(manual)).toEqual([['ZID POINT-TO-POINT', null]])
    expect(await requirements(event)).toEqual([['ZID RNAV-ARRIVAL', 2]])
  })

  it('stops for a criteria the CMS doesn’t hold for ZID, naming the route', async () => {
    await makeCriteria('ZYY', 'RNAV-ARRIVAL')
    const route = await makeRoute({ routeString: '..QQBBB.' })
    await migration.down(args())
    try {
      await oldRequirement(route, 1, 'rnav-arrival', 7)

      expect(await message(migration.up(args()))).toContain(
        `or that the CMS doesn't hold for ZID: route ..QQBBB. (${route}), rnav-arrival. Nothing was changed.`,
      )
      expect((await query('select criteria, priority from adars_nav_requirements')).rows).toEqual([
        { criteria: 'rnav-arrival', priority: '7' },
      ])
    } finally {
      await query('delete from adars_nav_requirements')
      await migration.up(args())
    }
  })

  it('stops for a value that is none of the three, naming the route', async () => {
    await makeCriteria('ZID', 'QD-OTHER')
    const route = await makeRoute({ source: 'adar', adarId: 'QDROUTE', routeString: '..QQAAA.' })
    await migration.down(args())
    try {
      await query(`alter type enum_adars_nav_requirements_criteria add value 'qd-other'`)
      await oldRequirement(route, 1, 'qd-other', null)

      expect(await message(migration.up(args()))).toContain(
        `: route QDROUTE (${route}), qd-other. Nothing was changed.`,
      )
    } finally {
      await query('delete from adars_nav_requirements')
      await migration.up(args())
    }
  })

  it('goes back only where the old shape holds every route', async () => {
    const other = await makeCriteria('ZYY', 'RNAV-ARRIVAL')
    const excluded = await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'QDCLASS' },
    })
    const naming = await makeRoute({
      routeString: '..QQAAA.',
      navRequirements: [{ criteria: other }],
    })
    const excluding = await makeRoute({
      routeString: '..QQBBB.',
      excludedAircraftClasses: [excluded.id],
    })

    expect(await message(migration.down(args()))).toBe(
      `These routes name a criteria other than the three of ZID, or exclude an aircraft class: route ..QQAAA. (${naming}); route ..QQBBB. (${excluding}). Nothing was changed.`,
    )
  })
})
