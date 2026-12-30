import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { ValidationError, type Payload, type PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { aircraftOptions } from '@/courseware/event-aircraft'
import * as scenarioMigration from '@/migrations/20261026_021707_scenario_positions_and_difficulty'
import * as pickMigration from '@/migrations/20261230_034427_scenarios_pick_atctrainer'
import * as eventAircraftMigration from '@/migrations/20261230_041557_scenario_event_aircraft'
import type { Position, Scenario, User } from '@/payload-types'
import { atctrainerScenario, callEndpoint, position, resetDatabase, testPayload } from './helpers'

let payload: Payload
/** Live positions any scenario here may pick. */
let tower: Position
let center: Position

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  tower = await position(payload, 'XYZ_TWR', { name: 'Example Tower' })
  center = await position(payload, 'XYZ_83_CTR', { name: 'Example 83', shortName: 'EXA 83' })
})

async function course(code: string, authors: string[] = []) {
  const record = await payload.create({
    collection: 'courses',
    data: { code, title: code, authors },
  })
  const version = await payload.create({
    collection: 'course-versions',
    data: { course: record.id, number: 1, status: 'draft' },
  })
  return { course: record, version }
}

/**
 * What a scenario is saved with, but for its course: a pick of its own, "Busy afternoon" at XYZ
 * with this student position, and the teacher on the center.
 */
async function setup(student: Position = tower) {
  const taken = { name: 'Busy afternoon', studentPosition: student.id }
  const pick = await atctrainerScenario(payload, taken)
  return { atctrainerScenario: pick.id, ...taken, teacherPosition: center.id }
}

async function scenario(courseId: string) {
  return payload.create({
    collection: 'scenarios',
    depth: 0,
    data: { course: courseId, ...(await setup()) },
  })
}

async function refusal(promise: Promise<unknown>): Promise<{ path: string; message: string }[]> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ValidationError)
      return error.data.errors.map(({ path, message }) => ({ path, message }))
    throw error
  }
  throw new Error('Expected the save to be refused')
}

describe('scenarios', () => {
  it('hold no tasks', async () => {
    const { course: owner } = await course('X-TWR')

    const created = await scenario(owner.id)

    expect(created).not.toHaveProperty('practicalTasks')
    expect(
      payload.collections.scenarios.config.flattenedFields.map((field) => field.name),
    ).not.toContain('practicalTasks')
  })

  it('is retired, not deleted', async () => {
    const { course: owner } = await course('X-TWR')
    const user = await payload.create({
      collection: 'users',
      data: { email: 'lead@example.com', password: 'example-password' },
    })
    const created = await scenario(owner.id)

    await expect(
      payload.delete({ collection: 'scenarios', id: created.id, overrideAccess: false, user }),
    ).rejects.toThrow()
    const retired = await payload.update({
      collection: 'scenarios',
      id: created.id,
      data: { retired: true },
    })
    expect(retired.retired).toBe(true)
  })
})

describe('a scenario saved by its course’s author', () => {
  const RETIRED = 'This position is retired. Pick one vNAS still lists.'

  let author: User
  let courseId: string

  beforeEach(async () => {
    author = await payload.create({
      collection: 'users',
      data: { email: 'author@example.com', password: 'example-password', cid: '1000001' },
    })
    courseId = (await course('X-TWR', [author.cid!])).course.id
  })

  async function save(data: Partial<Scenario>, student?: Position) {
    return payload.create({
      collection: 'scenarios',
      depth: 0,
      data: { course: courseId, ...(await setup(student)), ...data },
      user: author,
      overrideAccess: false,
    })
  }

  function change(id: string, data: Partial<Scenario>) {
    return payload.update({
      collection: 'scenarios',
      id,
      depth: 0,
      data,
      user: author,
      overrideAccess: false,
    })
  }

  it('lets their course author set a description', async () => {
    const saved = await save({ description: 'Three departures, flight plans filed.' })

    expect(saved).toMatchObject({ description: 'Three departures, flight plans filed.' })
    expect(saved).not.toHaveProperty('mode')
    const changed = await change(saved.id, { description: 'Reworded.' })
    expect(changed).toMatchObject({ description: 'Reworded.' })
  })

  it('takes its name, airport and student position from its pick, whatever was sent', async () => {
    const saved = await save({
      name: 'Typed name',
      airport: 'KTYP',
      studentPosition: center.id,
    })
    const taken = { name: 'Busy afternoon', airport: 'XYZ', studentPosition: tower.id }
    expect(saved).toMatchObject(taken)

    expect(
      await change(saved.id, { name: 'Typed name', airport: 'KTYP', studentPosition: center.id }),
    ).toMatchObject(taken)

    // Another pick, from which vNAS names no primary airport.
    const other = await atctrainerScenario(payload, {
      name: 'Quiet night',
      airportCode: null,
      studentPosition: center.id,
    })
    expect(await change(saved.id, { atctrainerScenario: other.id })).toMatchObject({
      name: 'Quiet night',
      airport: '',
      studentPosition: center.id,
    })
  })

  it('follows a change to its pick when it is next saved', async () => {
    const saved = await save({})
    await payload.update({
      collection: 'atctrainer-scenarios',
      id: saved.atctrainerScenario as string,
      data: { name: 'Busy evening', airportCode: 'ABC', studentPosition: center.id },
    })

    expect(await change(saved.id, { description: 'Reworded.' })).toMatchObject({
      name: 'Busy evening',
      airport: 'ABC',
      studentPosition: center.id,
    })
  })

  it('may pick the same ATCTrainer scenario as another', async () => {
    const first = await save({})
    const second = await save({ atctrainerScenario: first.atctrainerScenario })

    expect(second.id).not.toBe(first.id)
    expect(second.atctrainerScenario).toBe(first.atctrainerScenario)
    expect(second.name).toBe(first.name)
  })

  it('is refused without a pick, however it lost it', async () => {
    const refused = [{ path: 'atctrainerScenario', message: 'Pick the ATCTrainer scenario.' }]

    expect(await refusal(save({ atctrainerScenario: null }))).toEqual(refused)
    // As the form sends a new scenario, whose name and student position nobody can type.
    expect(
      await refusal(save({ atctrainerScenario: null, name: null!, studentPosition: null! })),
    ).toEqual(refused)
    const saved = await save({})
    expect(await refusal(change(saved.id, { atctrainerScenario: null }))).toEqual(refused)
    // Retiring is staff's, so an author's save doesn't retire it.
    expect(await refusal(save({ atctrainerScenario: null, retired: true }))).toEqual(refused)
  })

  it('needs no pick when the save leaves it retired, and then keeps what it holds', async () => {
    const saved = await save({})
    const retired = await payload.update({
      collection: 'scenarios',
      id: saved.id,
      depth: 0,
      data: { atctrainerScenario: null, retired: true },
    })
    const held = { name: 'Busy afternoon', airport: 'XYZ', studentPosition: tower.id }
    expect(retired).toMatchObject({ atctrainerScenario: null, retired: true, ...held })

    expect(
      await change(saved.id, {
        name: 'Typed name',
        airport: 'KTYP',
        studentPosition: center.id,
        description: 'Reworded.',
      }),
    ).toMatchObject({ ...held, description: 'Reworded.' })
    // Back in use, it needs one.
    expect(
      await refusal(
        payload.update({ collection: 'scenarios', id: saved.id, data: { retired: false } }),
      ),
    ).toEqual([{ path: 'atctrainerScenario', message: 'Pick the ATCTrainer scenario.' }])
  })

  it('is refused a pick whose student position Positions lacks', async () => {
    const pick = await atctrainerScenario(payload, { name: 'Quiet night' })

    expect(await refusal(save({ atctrainerScenario: pick.id }))).toEqual([
      {
        path: 'atctrainerScenario',
        message:
          "That ATCTrainer scenario's student position isn't in Positions. Sync positions, then scenarios.",
      },
    ])
  })

  it('is refused a pick vNAS has removed, unless it already has it', async () => {
    const saved = await save({})
    const pick = saved.atctrainerScenario as string
    await payload.update({
      collection: 'atctrainer-scenarios',
      id: pick,
      data: { removed: true },
    })

    expect(await change(saved.id, { description: 'Reworded.' })).toMatchObject({
      atctrainerScenario: pick,
      name: 'Busy afternoon',
    })
    expect(await refusal(save({ atctrainerScenario: pick }))).toEqual([
      {
        path: 'atctrainerScenario',
        message: expect.stringContaining('This field has the following invalid selections:'),
      },
    ])
  })

  it('is refused a pick that doesn’t exist', async () => {
    expect(await refusal(save({ atctrainerScenario: tower.id }))).toEqual([
      {
        path: 'atctrainerScenario',
        message: expect.stringContaining('This field has the following invalid selections:'),
      },
    ])
  })

  it('needs a teacher position', async () => {
    expect(await refusal(save({ teacherPosition: null! }))).toEqual([
      { path: 'teacherPosition', message: 'This field is required.' },
    ])
  })

  it('refuses a retired teacher position, and takes a retired student position from its pick', async () => {
    const dropped = await position(payload, 'XYZ_GND', { retired: true })

    expect(await refusal(save({ teacherPosition: dropped.id }))).toEqual([
      { path: 'teacherPosition', message: RETIRED },
    ])
    expect(await save({}, dropped)).toMatchObject({ studentPosition: dropped.id })
  })

  it('keeps a position it already names when vNAS drops it', async () => {
    const saved = await save({})
    await payload.update({ collection: 'positions', id: center.id, data: { retired: true } })

    const changed = await change(saved.id, { description: 'Reworded.' })

    expect(changed).toMatchObject({ description: 'Reworded.', teacherPosition: center.id })
  })

  it('refuses a retired position it does not already name', async () => {
    const saved = await save({})
    const dropped = await position(payload, 'XYZ_GND', { retired: true })

    expect(await refusal(change(saved.id, { teacherPosition: dropped.id }))).toEqual([
      { path: 'teacherPosition', message: RETIRED },
    ])
  })

  it('keeps a retired position only in the slot that names it', async () => {
    const saved = await save({})
    await payload.update({ collection: 'positions', id: tower.id, data: { retired: true } })
    await payload.update({ collection: 'positions', id: center.id, data: { retired: true } })

    // Each stays where it is, even when the save sets it again.
    expect(await change(saved.id, { teacherPosition: center.id })).toMatchObject({
      studentPosition: tower.id,
      teacherPosition: center.id,
    })
    // The student's, picked for the teacher.
    expect(await refusal(change(saved.id, { teacherPosition: tower.id }))).toEqual([
      { path: 'teacherPosition', message: RETIRED },
    ])
  })

  it('saves scenario events, which come back in the saved order with their tags', async () => {
    const events = [
      {
        difficulty: 'hard',
        callsign: 'AAL1423',
        aircraftType: 'A321',
        description: 'Asks for 5000.',
      },
      { difficulty: 'easy', description: 'TMU ground stop on the north flow.' },
      { difficulty: 'medium', callsign: 'DAL9', description: 'Asks to taxi to the ramp.' },
    ] as const
    const saved = await save({ events: events.map((event) => ({ ...event })) })

    const read = await payload.findByID({ collection: 'scenarios', id: saved.id, depth: 0 })
    expect(
      read.events?.map(({ difficulty, callsign, aircraftType, description }) => ({
        difficulty,
        callsign: callsign ?? null,
        aircraftType: aircraftType ?? null,
        description,
      })),
    ).toEqual(
      events.map((event) => ({
        callsign: null,
        aircraftType: null,
        ...event,
      })),
    )

    const reordered = await change(saved.id, {
      events: [...read.events!].reverse().map(({ id: _id, ...event }) => event),
    })
    expect(reordered.events?.map(({ description }) => description)).toEqual(
      events.map(({ description }) => description).reverse(),
    )
  })

  describe('with events tied to its pick’s aircraft', () => {
    const plane = (vnasId: string, callsign: string, removed = false) => ({
      vnasId,
      callsign,
      aircraftType: 'E170',
      difficulty: 'hard' as const,
      removed,
    })
    const typed = { callsign: 'TYPED1', aircraftType: 'A321', difficulty: 'easy' as const }
    const taken = { callsign: 'QQQ101', aircraftType: 'E170', difficulty: 'hard' }

    async function pickWith(...aircraft: ReturnType<typeof plane>[]) {
      const pick = await atctrainerScenario(payload, {
        name: 'Made-up push',
        studentPosition: tower.id,
        aircraft,
      })
      return pick.id
    }

    it('sets their callsign, type and difficulty from it whatever was sent, and keeps what is typed by hand', async () => {
      const pick = await pickWith(plane('made-up-1', 'QQQ101'), plane('made-up-2', 'QQQ202', true))
      const saved = await save({
        atctrainerScenario: pick,
        events: [
          { ...typed, aircraft: 'made-up-1', description: 'Asks to taxi.' },
          { ...typed, description: 'Asks for 5000.' },
          // The same aircraft again, with nothing sent for the three.
          { aircraft: 'made-up-1', description: 'Asks to return.' } as never,
          { ...typed, aircraft: 'made-up-2', description: 'Has gone from vNAS.' },
        ],
      })

      const expected = [
        { ...taken, aircraft: 'made-up-1', description: 'Asks to taxi.' },
        { ...typed, aircraft: null, description: 'Asks for 5000.' },
        { ...taken, aircraft: 'made-up-1', description: 'Asks to return.' },
        { ...taken, callsign: 'QQQ202', aircraft: 'made-up-2', description: 'Has gone from vNAS.' },
      ]
      expect(saved.events).toMatchObject(expected)

      const changed = await change(saved.id, {
        events: saved.events!.map((event) => ({ ...event, callsign: 'TYPED2' })),
      })
      expect(changed.events).toMatchObject([
        expected[0],
        { ...expected[1], callsign: 'TYPED2' },
        expected[2],
        expected[3],
      ])
    })

    it('keeps an aircraft the pick lacks, with the event’s last values', async () => {
      const saved = await save({
        atctrainerScenario: await pickWith(plane('made-up-1', 'QQQ101')),
        events: [{ ...typed, aircraft: 'made-up-1', description: 'Asks to taxi.' }],
      })
      const other = await pickWith(plane('made-up-3', 'QQQ303'))

      const changed = await change(saved.id, {
        atctrainerScenario: other,
        events: [
          { ...saved.events![0], ...typed },
          // New, so what is sent is all there is to keep.
          { ...typed, aircraft: 'nowhere', description: 'From elsewhere.' },
        ],
      })
      expect(changed.events).toMatchObject([
        { ...taken, id: saved.events![0].id, aircraft: 'made-up-1' },
        { ...typed, aircraft: 'nowhere' },
      ])
    })

    it('keeps their values when it is retired without a pick', async () => {
      const saved = await save({
        atctrainerScenario: await pickWith(plane('made-up-1', 'QQQ101')),
        events: [{ ...typed, aircraft: 'made-up-1', description: 'Asks to taxi.' }],
      })
      const retired = await payload.update({
        collection: 'scenarios',
        id: saved.id,
        data: { atctrainerScenario: null, retired: true },
      })
      expect(retired.events).toMatchObject([{ ...taken, aircraft: 'made-up-1' }])
    })

    it('offers them by callsign, type and difficulty, a removed one only where it is already named', () => {
      const aircraft = [
        { ...plane('made-up-1', 'QQQ101'), start: null, presetCommands: [], flightPlan: null },
        {
          ...plane('made-up-2', 'QQQ202', true),
          start: null,
          presetCommands: [],
          flightPlan: null,
        },
      ]
      const byHand = { label: 'By hand', value: 'by-hand' }
      const first = { label: 'QQQ101 · E170 · Hard', value: 'made-up-1' }

      expect(aircraftOptions(aircraft, {})).toEqual([byHand, first])
      expect(aircraftOptions(aircraft, { aircraft: 'made-up-2' })).toEqual([
        byHand,
        first,
        { label: 'QQQ202 · E170 · Hard (removed)', value: 'made-up-2' },
      ])
      // Not in the pick: by the values the event last had.
      expect(aircraftOptions(aircraft, { ...typed, aircraft: 'nowhere' })).toEqual([
        byHand,
        first,
        { label: 'TYPED1 · A321 · Easy (removed)', value: 'nowhere' },
      ])
      // The pick isn't read yet.
      expect(aircraftOptions(null, { ...typed, aircraft: 'made-up-1' })).toEqual([
        byHand,
        { label: 'TYPED1 · A321 · Easy', value: 'made-up-1' },
      ])
    })
  })

  it('refuses an event with no description, naming its path', async () => {
    const refused = await refusal(
      save({
        events: [{ difficulty: 'easy', description: 'Fine.' }, { difficulty: 'hard' } as never],
      }),
    )
    expect(refused.map(({ path, message }) => [path, message])).toEqual([
      ['events.1.description', 'This field is required.'],
    ])
  })

  it('saves an event given no difficulty as easy', async () => {
    const saved = await save({ events: [{ description: 'Asks for flight following.' } as never] })
    expect(saved.events?.[0]).toMatchObject({ difficulty: 'easy' })
  })

  it('heads its events list "Scenario events"', () => {
    const field = payload.collections.scenarios.config.fields.find(
      (candidate) => 'name' in candidate && candidate.name === 'events',
    )
    expect(field).toMatchObject({ label: 'Scenario events' })
  })

  it('refuses a difficulty other than Easy, Medium or Hard', async () => {
    const refused = await refusal(
      save({ events: [{ difficulty: 'very hard' as never, description: 'Too much.' }] }),
    )
    expect(refused.map(({ path, message }) => [path, message])).toEqual([
      ['events.0.difficulty', 'This field has an invalid selection.'],
    ])
  })
})

describe('the migration to scenario events', () => {
  const migration = () => import('@/migrations/20261122_184941_scenario_events')

  it('keeps scenarios of every old difficulty and drops the column and its type', async () => {
    const { pool, drizzle } = payload.db as unknown as PostgresAdapter
    const { course: owner } = await course('X-TWR')
    const args = { db: drizzle, payload, req: {} as PayloadRequest }
    const { up, down } = await migration()

    // Back to the old shape, then fill it as the old schema allowed.
    await down(args)
    try {
      for (const [name, difficulty] of [
        ['Busy afternoon', 'hard'],
        ['Quiet morning', 'easy'],
        ['Night shift', 'medium'],
        ['No difficulty', null],
      ] as const) {
        await pool.query(
          `insert into "scenarios" ("id", "course_id", "name", "airport", "student_position_id",
            "teacher_position_id", "difficulty") values (gen_random_uuid(), $1, $2, 'KXYZ', $3, $4, $5)`,
          [owner.id, name, tower.id, center.id, difficulty],
        )
      }
    } finally {
      await up(args)
      // It makes the events' table as it was then; this brings the table to its present shape.
      await eventAircraftMigration.up(args)
    }

    const { rows } = await pool.query(`select "name", "airport" from "scenarios" order by "name"`)
    expect(rows).toEqual([
      { name: 'Busy afternoon', airport: 'KXYZ' },
      { name: 'Night shift', airport: 'KXYZ' },
      { name: 'No difficulty', airport: 'KXYZ' },
      { name: 'Quiet morning', airport: 'KXYZ' },
    ])
    const columns = await pool.query(
      `select column_name from information_schema.columns
       where table_name = 'scenarios' and column_name = 'difficulty'`,
    )
    expect(columns.rows).toEqual([])
    const types = await pool.query(
      `select typname from pg_type where typname = 'enum_scenarios_difficulty'`,
    )
    expect(types.rows).toEqual([])
    const events = await pool.query(`select count(*)::int as n from "scenarios_events"`)
    expect(events.rows).toEqual([{ n: 0 }])
  })
})

describe('the migration to ATCTrainer scenarios picked', () => {
  it('carries existing scenarios with no pick and all else they hold, and drops the typed link', async () => {
    const { pool, drizzle } = payload.db as unknown as PostgresAdapter
    const { course: owner } = await course('X-TWR')
    const events = [{ difficulty: 'hard' as const, callsign: 'QQQ101', description: 'Calls.' }]
    const made = await payload.create({
      collection: 'scenarios',
      data: { course: owner.id, ...(await setup()), description: 'As it was.', events },
    })
    const args = { db: drizzle, payload, req: {} as PayloadRequest }

    // Back to the old shape, then fill it as the old schema allowed.
    await pickMigration.down(args)
    try {
      await pool.query(
        `update "scenarios" set "name" = 'Typed name', "airport" = 'KXYZ', "atctrainer" = 'made-up-link'`,
      )
    } finally {
      await pickMigration.up(args)
    }

    expect(await payload.findByID({ collection: 'scenarios', id: made.id, depth: 0 })).toEqual({
      id: made.id,
      course: owner.id,
      atctrainerScenario: null,
      name: 'Typed name',
      airport: 'KXYZ',
      studentPosition: tower.id,
      teacherPosition: center.id,
      description: 'As it was.',
      events: [expect.objectContaining({ ...events[0], id: made.events![0].id })],
      retired: false,
      createdAt: made.createdAt,
      updatedAt: made.updatedAt,
    })
    const { rows } = await pool.query(
      `select column_name from information_schema.columns
       where table_name = 'scenarios' and column_name = 'atctrainer'`,
    )
    expect(rows).toEqual([])
  })
})

describe('the migration to events tied to an aircraft', () => {
  it('leaves existing events as they were, tied to none', async () => {
    const { drizzle } = payload.db as unknown as PostgresAdapter
    const { course: owner } = await course('X-TWR')
    const events = [
      { difficulty: 'hard' as const, callsign: 'QQQ101', description: 'Calls.' },
      { difficulty: 'easy' as const, description: 'Calls again.' },
    ]
    const made = await payload.create({
      collection: 'scenarios',
      depth: 0,
      data: { course: owner.id, ...(await setup()), events },
    })
    const args = { db: drizzle, payload, req: {} as PayloadRequest }

    await eventAircraftMigration.down(args)
    await eventAircraftMigration.up(args)

    const read = await payload.findByID({ collection: 'scenarios', id: made.id, depth: 0 })
    expect(read).toEqual(made)
    expect(read.events!.map(({ aircraft }) => aircraft)).toEqual([null, null])
  })
})

describe('the migration to Easy, Medium and Hard', () => {
  type OldScenario = { course: string; name: string; difficulty: string | null }

  /**
   * Runs the migration over scenarios in the old shape, as far as its check reads them, and
   * returns the message it stopped with. Every scenario is still there afterwards, unchanged.
   */
  async function refusalOver(scenarios: OldScenario[]): Promise<string> {
    const { pool, drizzle } = payload.db as unknown as PostgresAdapter
    const courses = new Map<string, string>()
    for (const { course: code } of scenarios) {
      if (!courses.has(code)) courses.set(code, (await course(code)).course.id)
    }
    await pool.query(`alter table "scenarios" rename to "scenarios_aside"`)
    try {
      await pool.query(`create table "scenarios" ("id" uuid primary key, "course_id" uuid not null,
        "name" varchar not null, "difficulty" varchar)`)
      for (const { course: code, name, difficulty } of scenarios) {
        await pool.query(`insert into "scenarios" values (gen_random_uuid(), $1, $2, $3)`, [
          courses.get(code),
          name,
          difficulty,
        ])
      }
      const message = await scenarioMigration
        .up({ db: drizzle, payload, req: {} as PayloadRequest })
        .then(
          () => 'The migration did not stop',
          (error: Error) => error.message,
        )
      const { rows } = await pool.query(`select "name", "difficulty" from "scenarios"`)
      expect(rows).toHaveLength(scenarios.length)
      expect(rows).toEqual(
        expect.arrayContaining(scenarios.map(({ name, difficulty }) => ({ name, difficulty }))),
      )
      return message
    } finally {
      await pool.query(`drop table if exists "scenarios"`)
      await pool.query(`alter table "scenarios_aside" rename to "scenarios"`)
    }
  }

  it('stops, naming them, when a difficulty is not Easy, Medium or Hard', async () => {
    expect(
      await refusalOver([
        { course: 'X-TWR', name: 'Busy afternoon', difficulty: 'Hard' },
        { course: 'X-TWR', name: 'Quiet morning', difficulty: 'EASY' },
        { course: 'X-TWR', name: 'Night shift', difficulty: 'Very hard' },
        { course: 'X-APP', name: 'Arrival push', difficulty: '3/5' },
        { course: 'X-APP', name: 'Light traffic', difficulty: null },
        { course: 'X-APP', name: 'Blank', difficulty: '' },
      ]),
    ).toBe(
      'These scenarios have a difficulty other than Easy, Medium or Hard: ' +
        'X-APP Arrival push ("3/5"), X-TWR Night shift ("Very hard"). ' +
        'Change each to Easy, Medium or Hard, or clear it, then migrate again.',
    )
  })
})

describe('scenarios offered by a lesson plan', () => {
  it('may only be scenarios of the lesson plan’s own course', async () => {
    const { version } = await course('X-TWR')
    const { course: other } = await course('X-APP')
    const elsewhere = await scenario(other.id)

    await expect(
      payload.create({
        collection: 'lesson-plans',
        data: { courseVersion: version.id, scenarios: [elsewhere.id] },
      }),
    ).rejects.toThrow()
  })

  async function served(data: Partial<Scenario>) {
    const { course: owner, version } = await course('X-TWR')
    const offered = await payload.create({
      collection: 'scenarios',
      data: { course: owner.id, ...(await setup()), ...data },
    })
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: version.id, scenarios: [offered.id] },
    })
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Tower', lessonPlans: [plan.id] }] },
    })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')
    return { offered, scenarios: body.modules[0].lessonPlans[0].scenarios }
  }

  it('are served with their positions, description and events, an empty ATCTrainer link, and no tasks, mode or difficulty', async () => {
    const { offered, scenarios } = await served({
      description: 'Three departures, flight plans filed.',
      events: [
        {
          difficulty: 'medium',
          callsign: 'AAL1423',
          aircraftType: 'A321',
          description: 'Asks for 5000.',
        },
        { difficulty: 'easy', description: 'TMU ground stop.' },
      ],
    })

    expect(scenarios).toEqual([
      {
        id: offered.id,
        name: 'Busy afternoon',
        airport: 'XYZ',
        // Each position by its vNAS id.
        studentPosition: 'vnas-XYZ_TWR',
        teacherPosition: 'vnas-XYZ_83_CTR',
        description: 'Three departures, flight plans filed.',
        // In the scenario's order, an unset callsign or type as an empty string.
        events: [
          {
            id: offered.events![0].id,
            difficulty: 'medium',
            callsign: 'AAL1423',
            aircraftType: 'A321',
            description: 'Asks for 5000.',
          },
          {
            id: offered.events![1].id,
            difficulty: 'easy',
            callsign: '',
            aircraftType: '',
            description: 'TMU ground stop.',
          },
        ],
        atctrainer: '',
        retired: false,
      },
    ])
    expect(scenarios[0]).not.toHaveProperty('mode')
    expect(scenarios[0]).not.toHaveProperty('difficulty')
  })

  it('serve an empty description when unset', async () => {
    const { scenarios } = await served({})

    expect(scenarios[0]).toMatchObject({ description: '' })
  })

  it('serve no events for a scenario with none', async () => {
    const { scenarios } = await served({})

    expect(scenarios[0]).toMatchObject({ events: [] })
    expect(scenarios[0]).not.toHaveProperty('position')
  })

  it('serve a position vNAS has since dropped, as the scenario names it', async () => {
    await served({})
    await payload.update({ collection: 'positions', id: center.id, data: { retired: true } })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    expect(body.modules[0].lessonPlans[0].scenarios[0].teacherPosition).toBe('vnas-XYZ_83_CTR')
    const catalogue = await callEndpoint(payload, '/courseware/catalogue')
    expect(catalogue.body.positions).toContainEqual(
      expect.objectContaining({ id: 'vnas-XYZ_83_CTR', retired: true }),
    )
  })

  it('serve both positions as vNAS ids, each found in the catalogue’s positions', async () => {
    const { scenarios } = await served({})
    const catalogue = await callEndpoint(payload, '/courseware/catalogue')
    const ids = catalogue.body.positions.map((found: { id: string }) => found.id)

    expect(scenarios[0].studentPosition).toBe('vnas-XYZ_TWR')
    expect(scenarios[0].teacherPosition).toBe('vnas-XYZ_83_CTR')
    expect(ids).toContain(scenarios[0].studentPosition)
    expect(ids).toContain(scenarios[0].teacherPosition)
  })
})
