import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_084159_adr_named_records'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that points each ADR's navigation requirements at the criteria the CMS holds, and
 * gives each crossing line's classes their facility, run over rows from before it. The test database
 * already has the new shape, so `down` first takes it away. The ADRs are made up.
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
/** A class; with no facility, as the migration before this leaves one that isn't national. */
const makeClass = async (facility: string | null, code: string) => {
  const { id } = await payload.create({
    collection: 'aircraft-classes',
    data: { facility: facility ?? 'ZID', code },
  })
  if (!facility) {
    await query('update aircraft_classes set facility = null where id = $1', [id])
  }
  return id
}

/** An ADR with a crossing line of each id. */
const makeAdr = async (adrId: string, lineIds: string[] = [], extra = {}) =>
  (
    await payload.create({
      collection: 'adrs',
      data: {
        artcc: 'ZID',
        adrId,
        airports: [airport],
        lowerAltitude: 0,
        upperAltitude: 99900,
        order: 1,
        crossingLines: lineIds.map((lineId) => ({ lineId, airports: ['KXAA', 'KXBB'] })),
        ...extra,
      },
    })
  ).id

/** A requirement as it was stored before. */
const oldRequirement = (adr: string, order: number, criteria: string, priority: number | null) =>
  query(
    `insert into adrs_nav_requirements (_order, _parent_id, id, criteria, priority)
     values ($1, $2, $3, $4, $5)`,
    [order, adr, `row-${adr}-${order}`, criteria, priority],
  )
/** A class code of the ADR's line at this place, from 0, as it was stored before. */
const oldLineClass = (adr: string, line: number, order: number, code: string) =>
  query(`insert into adrs_texts ("order", parent_id, path, text) values ($1, $2, $3, $4)`, [
    order,
    adr,
    `crossingLines.${line}.aircraftClasses`,
    code,
  ])

const message = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the migration to stop')
}

const stored = async (id: string) => {
  const adr = await payload.findByID({ collection: 'adrs', id, depth: 1 })
  return {
    requirements: (adr.navRequirements ?? []).map(({ criteria, priority }) => [
      (criteria as { title: string }).title,
      priority ?? null,
    ]),
    lines: (adr.crossingLines ?? []).map(({ lineId, airports, classCriteria }) => ({
      lineId,
      airports,
      classes: (classCriteria ?? []).map(({ facility, code, excluded }) => [
        facility ?? null,
        code,
        excluded,
      ]),
    })),
  }
}

describe('the migration of the ADRs’ navigation requirements and lines’ classes', () => {
  it('points each requirement at ZID’s criteria of that name', async () => {
    // ZID's first for one and last for the others, so that taking either end is wrong.
    await makeCriteria('ZID', 'RNAV-ARRIVAL')
    for (const id of ['POINT-TO-POINT', 'RNAV-ARRIVAL', 'RNAV-DEPARTURE']) {
      await makeCriteria('ZYY', id)
    }
    await makeCriteria('ZID', 'POINT-TO-POINT')
    await makeCriteria('ZID', 'RNAV-DEPARTURE')
    const first = await makeAdr('QDDEP1')
    const second = await makeAdr('QDDEP2')
    await migration.down(args())
    try {
      await oldRequirement(first, 1, 'rnav-departure', 4)
      await oldRequirement(first, 2, 'rnav-arrival', null)
      await oldRequirement(second, 1, 'point-to-point', 2)
    } finally {
      await migration.up(args())
    }

    expect((await stored(first)).requirements).toEqual([
      ['ZID RNAV-DEPARTURE', 4],
      ['ZID RNAV-ARRIVAL', null],
    ])
    expect((await stored(second)).requirements).toEqual([['ZID POINT-TO-POINT', 2]])
  })

  it('gives each line’s classes the facility of the class of that code, in their order', async () => {
    await makeClass('NAT', 'NATQQ')
    await makeClass('ZYY', 'QYCLASS')
    await makeClass(null, 'QDOLD')
    const first = await makeAdr('QDDEP1', ['QDLINE1', 'QDLINE2'])
    const second = await makeAdr('QDDEP2', ['QDLINE3'])
    await migration.down(args())
    try {
      // The second in the list first, and each ADR's lines apart.
      await oldLineClass(first, 1, 2, 'NATQQ')
      await oldLineClass(first, 1, 1, 'QYCLASS')
      await oldLineClass(second, 0, 1, 'QDOLD')
    } finally {
      await migration.up(args())
    }

    const airports = ['KXAA', 'KXBB']
    expect((await stored(first)).lines).toEqual([
      { lineId: 'QDLINE1', airports, classes: [] },
      {
        lineId: 'QDLINE2',
        airports,
        classes: [
          ['ZYY', 'QYCLASS', false],
          ['NAT', 'NATQQ', false],
        ],
      },
    ])
    expect((await stored(second)).lines).toEqual([
      { lineId: 'QDLINE3', airports, classes: [[null, 'QDOLD', false]] },
    ])
    const left = await query(`select path from adrs_texts where path like '%aircraftClasses'`)
    expect(left.rows).toEqual([])
  })

  it('goes back and forth without losing a line’s classes or a requirement', async () => {
    await makeClass('NAT', 'NATQQ')
    await makeClass('ZYY', 'QYCLASS')
    const classCriteria = [
      { facility: 'ZYY', code: 'QYCLASS', excluded: false },
      { facility: 'NAT', code: 'NATQQ', excluded: false },
    ]
    const adr = await makeAdr('QDDEP1', [], {
      navRequirements: [{ criteria: await makeCriteria('ZID', 'RNAV-ARRIVAL'), priority: 3 }],
      crossingLines: [{ lineId: 'QDLINE1' }, { lineId: 'QDLINE2', classCriteria }],
    })
    const before = await stored(adr)
    expect(before.lines[1].classes).toHaveLength(2)

    await migration.down(args())
    await migration.up(args())

    expect(await stored(adr)).toEqual(before)
  })

  it('stops for a criteria the CMS doesn’t hold for ZID, naming the ADR', async () => {
    await makeCriteria('ZYY', 'RNAV-ARRIVAL')
    const adr = await makeAdr('QDDEP1')
    await migration.down(args())
    try {
      await oldRequirement(adr, 1, 'rnav-arrival', 7)

      expect(await message(migration.up(args()))).toContain(
        "or that the CMS doesn't hold for ZID: ADR QDDEP1, rnav-arrival. Nothing was changed.",
      )
      expect((await query('select criteria, priority from adrs_nav_requirements')).rows).toEqual([
        { criteria: 'rnav-arrival', priority: '7' },
      ])
    } finally {
      await query('delete from adrs_nav_requirements')
      await migration.up(args())
    }
  })

  it('stops for a value that is none of the three, naming the ADR', async () => {
    await makeCriteria('ZID', 'QD-OTHER')
    const adr = await makeAdr('QDDEP1')
    await migration.down(args())
    try {
      await query(`alter type enum_adrs_nav_requirements_criteria add value 'qd-other'`)
      await oldRequirement(adr, 1, 'qd-other', null)

      expect(await message(migration.up(args()))).toContain(
        ': ADR QDDEP1, qd-other. Nothing was changed.',
      )
    } finally {
      await query('delete from adrs_nav_requirements')
      await migration.up(args())
    }
  })

  it('stops for a line’s class that no facility has, or more than one, naming the line', async () => {
    await makeClass('ZYY', 'QSHARED')
    await makeClass('ZXX', 'QSHARED')
    await makeClass('ZYY', 'QYCLASS')
    const adr = await makeAdr('QDDEP1', ['QDLINE1', 'QDLINE2'])
    await migration.down(args())
    try {
      await oldLineClass(adr, 0, 1, 'QYCLASS')
      await oldLineClass(adr, 0, 2, 'QSHARED')
      await oldLineClass(adr, 1, 1, 'QNOWHERE')

      expect(await message(migration.up(args()))).toBe(
        "These crossing lines name an aircraft class the CMS doesn't hold, or holds for more than one facility: ADR QDDEP1, line QDLINE1, QSHARED; ADR QDDEP1, line QDLINE2, QNOWHERE. Nothing was changed.",
      )
    } finally {
      await query(`delete from adrs_texts where path like '%aircraftClasses'`)
      await migration.up(args())
    }
  })

  it('goes back only where the old shape holds every ADR', async () => {
    const excluded = await makeClass('ZYY', 'QYCLASS')
    const criteria = await makeCriteria('ZYY', 'RNAV-ARRIVAL')
    await makeAdr('QDDEP1', [], { navRequirements: [{ criteria }] })
    await makeAdr('QDDEP2', [], { excludedAircraftClasses: [excluded] })
    await makeAdr('QDDEP3', [], {
      crossingLines: [{ classCriteria: [{ facility: 'ZYY', code: 'QYCLASS', excluded: true }] }],
    })
    await makeAdr('QDDEP4', ['QDLINE1'])

    expect(await message(migration.down(args()))).toBe(
      'These ADRs name a criteria other than the three of ZID, or exclude an aircraft class: ADR QDDEP1; ADR QDDEP2; ADR QDDEP3. Nothing was changed.',
    )
  })
})
