import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { allDown, allUp, upUntilStopped } from './named-records-migrations'

/**
 * The migration that gives aircraft classes and navigation criteria the facility that owns them, run
 * over rows from before it, and the ACCriteria.xml upload that settles the classes it can't place.
 * It reads the tables that the migrations after it change, so they go back and come up with it. The
 * codes and ids are made up.
 */

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

const query = (text: string, values: unknown[] = []) =>
  (payload.db as unknown as PostgresAdapter).pool.query(text, values)

const classes = async () =>
  (await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })).docs.map(
    ({ code, facility, defined, label, editedSinceUpload }) => ({
      code,
      facility: facility ?? null,
      defined,
      label,
      editedSinceUpload,
    }),
  )

/** Rows as they were stored before, then the migration. */
async function migrated() {
  await allDown(payload)
  try {
    await query(
      `insert into aircraft_classes (id, code, label, edited_since_upload) values
         (gen_random_uuid(), 'NATQQ', 'National', false),
         (gen_random_uuid(), 'QYLINES', 'Another center’s', false),
         (gen_random_uuid(), 'QDHAND', 'Made by hand', true)`,
    )
    await query(
      `insert into nav_criteria (id, eram_id, "group") values
         (gen_random_uuid(), 'QD-ONE', 'Q1'), (gen_random_uuid(), 'QD-TWO', 'Q2')`,
    )
  } finally {
    await allUp(payload)
  }
}

beforeEach(async () => {
  await resetDatabase(payload)
  await migrated()
  editor = await payload.create({
    collection: 'users',
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
  })
})

const send = async (url: string, records: string) => {
  const formData = new FormData()
  const text = `<ACCriteria_Records>${records}</ACCriteria_Records>`
  formData.append('ACCriteria.xml', new File([text], 'ACCriteria.xml', { type: 'text/xml' }))
  const answer = await callEndpoint(payload, url, {
    method: 'post',
    token: null,
    user: editor,
    formData,
  })
  expect(answer.status).toBe(200)
  return answer.body.files.accriteria.records
}

const record = (facility: string, code: string) => `
  <AircraftClassCriteria>
    <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
    <OwningFacility>${facility}</OwningFacility>
    <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
  </AircraftClassCriteria>`

describe('the migration that adds facilities', () => {
  it('makes every stored criteria ZID’s, and defined', async () => {
    const { docs } = await payload.find({ collection: 'nav-criteria', sort: 'eramId' })
    expect(docs.map(({ eramId, facility, defined, group }) => [eramId, facility, defined, group]))
      // prettier-ignore
      .toEqual([
        ['QD-ONE', 'ZID', true, 'Q1'],
        ['QD-TWO', 'ZID', true, 'Q2'],
      ])
  })

  it('makes a class whose code starts NAT national, and leaves the rest without a facility', async () => {
    expect(await classes()).toEqual([
      {
        code: 'NATQQ',
        facility: 'NAT',
        defined: true,
        label: 'National',
        editedSinceUpload: false,
      },
      {
        code: 'QDHAND',
        facility: null,
        defined: true,
        label: 'Made by hand',
        editedSinceUpload: true,
      },
      {
        code: 'QYLINES',
        facility: null,
        defined: true,
        label: 'Another center’s',
        editedSinceUpload: false,
      },
    ])
  })

  it('leaves a class with no facility one an editor can save', async () => {
    const { docs } = await payload.find({
      collection: 'aircraft-classes',
      where: { code: { equals: 'QYLINES' } },
    })
    const saved = await payload.update({
      collection: 'aircraft-classes',
      id: docs[0].id,
      data: { label: 'Renamed' },
      user: editor,
      overrideAccess: false,
    })
    expect(saved).toMatchObject({ label: 'Renamed', facility: null })
  })
})

describe('a row the migrations after it can’t carry over', () => {
  const ROUTE = '00000000-0000-4000-8000-000000000001'
  const ADR = '00000000-0000-4000-8000-000000000002'
  const TABLES = ['aircraft_classes', 'nav_criteria', 'adars', 'adrs']

  /** Every column of the tables the migrations change, and every row of the ones they rewrite. */
  async function everything() {
    const columns = await query(
      `select table_name, column_name, data_type, is_nullable, column_default
       from information_schema.columns
       where table_schema = 'public' and table_name ~ $1 order by table_name, column_name`,
      [`^(${TABLES.join('|')})`],
    )
    const rows: Record<string, unknown[]> = {}
    for (const table of [...new Set(columns.rows.map((each) => each.table_name as string))]) {
      rows[table] = (await query(`select * from "${table}" t order by t::text`)).rows
    }
    return { columns: columns.rows, rows }
  }

  /** What the migrations say, run over these rows, with what was there before and after them. */
  async function stopped(rows: () => Promise<unknown>) {
    let applied = 0
    await allDown(payload)
    try {
      await query(
        `insert into adars (id, adar_id, route_string, "order") values ($1, 'QDROUTE', '..QQAAA.', 1)`,
        [ROUTE],
      )
      await query(
        `insert into adrs (id, adr_id, lower_altitude, upper_altitude, "order")
         values ($1, 'QDDEP', 0, 99900, 1)`,
        [ADR],
      )
      await query(
        `insert into adrs_crossing_lines (_order, _parent_id, id, line_id)
         values (1, $1, 'line-1', 'QDLINE1'), (2, $1, 'line-2', 'QDLINE2')`,
        [ADR],
      )
      await rows()
      const before = await everything()
      const run = await upUntilStopped(payload)
      applied = run.applied
      return { said: run.said, before, after: await everything() }
    } finally {
      await query('delete from adars')
      await query('delete from adrs')
      await allUp(payload, applied)
    }
  }

  const lineClass = (line: number, code: string) =>
    query(`insert into adrs_texts ("order", parent_id, path, text) values (1, $1, $2, $3)`, [
      ADR,
      `crossingLines.${line}.aircraftClasses`,
      code,
    ])
  const requirement = (table: string, parent: string, criteria: string) =>
    query(
      `insert into ${table}_nav_requirements (_order, _parent_id, id, criteria)
       values (1, $1, 'requirement', $2)`,
      [parent, criteria],
    )

  it('stops the first, a crossing line’s class the CMS lacks, with everything as it was', async () => {
    const { said, before, after } = await stopped(async () => {
      await lineClass(0, 'QYLINES')
      await lineClass(1, 'QNOWHERE')
    })

    expect(said).toBe(
      "These crossing lines name an aircraft class the CMS doesn't hold: ADR QDDEP, line QDLINE2, QNOWHERE. Nothing was changed.",
    )
    expect(before.rows.adrs_texts).toHaveLength(2)
    expect(after).toEqual(before)
  })

  it.each([
    ['adars', ROUTE, `route QDROUTE (${ROUTE})`],
    ['adrs', ADR, 'ADR QDDEP'],
  ])('stops the first, a criteria %s name that the CMS lacks', async (table, parent, named) => {
    const { said, before, after } = await stopped(() => requirement(table, parent, 'rnav-arrival'))

    expect(said).toBe(
      `These navigation requirements name a criteria that isn't RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT, or that the CMS doesn't hold: ${named}, rnav-arrival. Nothing was changed.`,
    )
    expect(before.rows[`${table}_nav_requirements`]).toHaveLength(1)
    expect(after).toEqual(before)
  })

  it.each([
    ['adars', ROUTE, `route QDROUTE (${ROUTE})`],
    ['adrs', ADR, 'ADR QDDEP'],
  ])('stops the first, a value in %s that is none of the three', async (table, parent, named) => {
    const { said, before, after } = await stopped(async () => {
      await query(`insert into nav_criteria (id, eram_id) values (gen_random_uuid(), 'QD-OTHER')`)
      await query(`alter type enum_${table}_nav_requirements_criteria add value 'qd-other'`)
      await requirement(table, parent, 'qd-other')
    })

    expect(said).toContain(`: ${named}, qd-other. Nothing was changed.`)
    expect(after).toEqual(before)
  })
})

describe('the next ACCriteria.xml', () => {
  it('matches a class with no facility on its code, and makes one it doesn’t have ZID’s', async () => {
    const file = record('NAT', 'NATQQ') + record('ZYY', 'QYLINES')
    const checked = await send('/routing/adaptation-upload/check', file)
    expect(checked).toMatchObject({
      added: [],
      changed: ['NAT NATQQ', 'ZYY QYLINES', 'ZID QDHAND'],
      editedByHand: [],
    })
    expect((await classes()).map(({ facility }) => facility)).toEqual(['NAT', null, null])

    expect(await send('/routing/adaptation-upload', file)).toEqual(checked)

    // The same three rows, no second one of any code, and the hand-made one's mark is kept.
    expect(
      (await classes()).map(({ code, facility, label, editedSinceUpload }) => [
        code,
        facility,
        label,
        editedSinceUpload,
      ]),
    ).toEqual([
      ['NATQQ', 'NAT', 'National', false],
      ['QDHAND', 'ZID', 'Made by hand', true],
      ['QYLINES', 'ZYY', 'Another center’s', false],
    ])
    expect(await send('/routing/adaptation-upload', file)).toMatchObject({
      added: [],
      changed: [],
      unchanged: ['NAT NATQQ', 'ZYY QYLINES'],
    })
  })

  it('leaves one alone where ZID already has a class of its code', async () => {
    await payload.create({ collection: 'aircraft-classes', data: { code: 'QDHAND' } })

    const report = await send('/routing/adaptation-upload', record('NAT', 'NATQQ'))

    expect(report.changed).toEqual(['NAT NATQQ', 'ZID QYLINES'])
    expect(
      (await classes())
        .filter(({ code }) => code === 'QDHAND')
        .map(({ facility }) => facility)
        .sort(),
    ).toEqual(['ZID', null])
  })
})
