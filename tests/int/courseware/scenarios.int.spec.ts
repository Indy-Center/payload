import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { ValidationError, type Payload, type PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { aircraftOf } from '@/atctrainer/aircraft'
import { aircraftOptions } from '@/courseware/event-aircraft'
import { detailsShown } from '@/courseware/flight-plan-details'
import * as scenarioMigration from '@/migrations/20261026_021707_scenario_positions_and_difficulty'
import * as pickMigration from '@/migrations/20261230_034427_scenarios_pick_atctrainer'
import * as eventAircraftMigration from '@/migrations/20261230_041557_scenario_event_aircraft'
import * as eventFlightPlanMigration from '@/migrations/20261230_043858_scenario_event_flight_plan'
import type { ScenarioEvent } from '@/courseware/document'
import type { AtctrainerScenario, Position, Scenario, User } from '@/payload-types'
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

  it('is refused a new pick whose student position Positions lacks', async () => {
    const pick = await atctrainerScenario(payload, { name: 'Quiet night' })
    const refused = [
      {
        path: 'atctrainerScenario',
        message:
          "That ATCTrainer scenario's student position isn't in Positions. Sync positions, then scenarios.",
      },
    ]

    expect(await refusal(save({ atctrainerScenario: pick.id }))).toEqual(refused)
    const saved = await save({})
    expect(await refusal(change(saved.id, { atctrainerScenario: pick.id }))).toEqual(refused)
  })

  it('still saves when the pick it has loses its student position, and keeps its last one', async () => {
    const saved = await save({})
    const pick = saved.atctrainerScenario as string
    await payload.update({
      collection: 'atctrainer-scenarios',
      id: pick,
      data: { name: 'Busy evening', studentPosition: null },
    })
    const kept = { atctrainerScenario: pick, name: 'Busy evening', studentPosition: tower.id }

    expect(
      await change(saved.id, { description: 'Reworded.', studentPosition: center.id }),
    ).toMatchObject({ ...kept, description: 'Reworded.' })
    // As the form does, sending the pick again.
    expect(await change(saved.id, { atctrainerScenario: pick })).toMatchObject(kept)
    expect(
      await payload.update({
        collection: 'scenarios',
        id: saved.id,
        depth: 0,
        data: { retired: true },
      }),
    ).toMatchObject({ ...kept, retired: true })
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

  describe('with flight plan details on an event', () => {
    const VNAS_HAS_IT = "ATCTrainer already has this aircraft's flight plan."
    const NOT_TIED = 'Tie the event to an aircraft to give it flight plan details.'
    const NO_RULES = 'Choose VFR or IFR for these details.'
    const NOT_AN_ALTITUDE = 'Give the altitude in feet, such as 3500.'

    const plan = {
      rules: 'IFR',
      departure: 'KCMH',
      destination: 'KSDF',
      cruiseAltitude: 24000,
      cruiseSpeed: 400,
      route: 'MADEE UPPPP',
      remarks: 'INVENTED',
      aircraftType: 'E170/L',
    }
    const plane = (vnasId: string, flightPlan: typeof plan | null) => ({
      vnasId,
      callsign: 'QQQ101',
      aircraftType: 'E170',
      difficulty: 'easy' as const,
      flightPlan,
    })
    const vfr = {
      rules: 'vfr' as const,
      destination: 'westbound',
      altitude: 4500,
      route: null,
      remarks: 'Asks for flight following.',
    }
    const ifr = {
      rules: 'ifr' as const,
      destination: 'KCVG',
      altitude: 9000,
      route: 'MADEE UPPPP',
      remarks: null,
    }
    const empty = { rules: null, destination: null, altitude: null, route: null, remarks: null }

    type Details = NonNullable<NonNullable<Scenario['events']>[number]['flightPlan']>
    const event = (aircraft: string | null, flightPlan?: Details) => ({
      aircraft,
      difficulty: 'easy' as const,
      description: 'Calls for the first time.',
      flightPlan,
    })

    /** A pick with two aircraft, `without` and `with` a flight plan from vNAS. */
    let pick: string
    beforeEach(async () => {
      const made = await atctrainerScenario(payload, {
        name: 'Made-up push',
        studentPosition: tower.id,
        aircraft: [plane('without', null), plane('with', plan)],
      })
      pick = made.id
    })

    const saveWith = (...events: ReturnType<typeof event>[]) =>
      save({ atctrainerScenario: pick, events })

    /** vNAS gives `without` a flight plan. */
    const vnasGivesOne = () =>
      payload.update({
        collection: 'atctrainer-scenarios',
        id: pick,
        data: { aircraft: [plane('without', plan), plane('with', plan)] },
      })

    it('keeps them where vNAS gives the aircraft no flight plan, each event its own', async () => {
      const saved = await saveWith(event('without', vfr), event('without', ifr), event('without'))

      const read = await payload.findByID({ collection: 'scenarios', id: saved.id, depth: 0 })
      expect(read.events!.map(({ flightPlan }) => flightPlan)).toEqual([vfr, ifr, empty])
    })

    it('refuses them on an event made by hand', async () => {
      const refused = [{ path: 'events.1.flightPlan.rules', message: NOT_TIED }]

      expect(await refusal(saveWith(event(null), event(null, vfr)))).toEqual(refused)
      expect(await refusal(saveWith(event(null), event(null, { remarks: 'Pop-up.' })))).toEqual(
        refused,
      )
      // One that had them, untied.
      const saved = await saveWith(event(null), event('without', vfr))
      const [first, second] = saved.events!
      expect(
        await refusal(change(saved.id, { events: [first, { ...second, aircraft: null }] })),
      ).toEqual(refused)
    })

    it('refuses them on an event whose aircraft has a flight plan', async () => {
      const refused = [{ path: 'events.0.flightPlan.rules', message: VNAS_HAS_IT }]

      expect(await refusal(saveWith(event('with', ifr)))).toEqual(refused)
      expect(await refusal(saveWith(event('with', { altitude: 0 })))).toEqual(refused)
      // The same details, moved with the event from an aircraft that has none.
      const saved = await saveWith(event('without', vfr))
      expect(
        await refusal(change(saved.id, { events: [{ ...saved.events![0], aircraft: 'with' }] })),
      ).toEqual(refused)
    })

    it('refuses details without VFR or IFR, whichever is given', async () => {
      for (const details of [
        { destination: 'KCVG' },
        { altitude: 0 },
        { route: 'MADEE' },
        { remarks: 'Closed traffic.' },
      ])
        expect(await refusal(saveWith(event('without', details)))).toEqual([
          { path: 'events.0.flightPlan.rules', message: NO_RULES },
        ])
    })

    it('takes blank details as none, on any event', async () => {
      const blank = { destination: '', altitude: null, route: ' ', remarks: '' }
      const saved = await saveWith(
        event(null, blank),
        event('with', blank),
        event('without', blank),
      )
      expect(saved.events).toHaveLength(3)
    })

    it('refuses an altitude that isn’t a whole number of feet from 0 to 60,000', async () => {
      for (const altitude of [3500.5, 70000, 60001, -1])
        expect(await refusal(saveWith(event('without', { ...vfr, altitude })))).toEqual([
          { path: 'events.0.flightPlan.altitude', message: NOT_AN_ALTITUDE },
        ])
      const saved = await saveWith(
        event('without', { ...vfr, altitude: 0 }),
        event('without', { ...vfr, altitude: 60000 }),
      )
      expect(saved.events!.map(({ flightPlan }) => flightPlan?.altitude)).toEqual([0, 60000])
    })

    it('refuses rules other than VFR or IFR', async () => {
      expect(await refusal(saveWith(event('without', { ...vfr, rules: 'svfr' as never })))).toEqual(
        [{ path: 'events.0.flightPlan.rules', message: 'This field has an invalid selection.' }],
      )
    })

    it('keeps them on an aircraft the pick lacks', async () => {
      const saved = await saveWith(event('nowhere', vfr))
      expect(saved.events![0].flightPlan).toEqual(vfr)
      const [held] = saved.events!
      const changed = await change(saved.id, { events: [{ ...held, flightPlan: ifr }] })
      expect(changed.events![0].flightPlan).toEqual(ifr)
    })

    it('still saves them unchanged once vNAS has a flight plan, and refuses to change them', async () => {
      const saved = await saveWith(event('without', vfr))
      const [held] = saved.events!
      await vnasGivesOne()

      const reworded = await change(saved.id, {
        events: [{ ...held, description: 'Reworded.' }],
      })
      expect(reworded.events![0]).toMatchObject({ description: 'Reworded.', flightPlan: vfr })
      // An empty text, as a form may send one never typed in, is no change.
      await change(saved.id, { events: [{ ...held, flightPlan: { ...vfr, route: '' } }] })

      for (const flightPlan of [ifr, { ...vfr, altitude: 5500 }, { ...vfr, remarks: null }])
        expect(await refusal(change(saved.id, { events: [{ ...held, flightPlan }] }))).toEqual([
          { path: 'events.0.flightPlan.rules', message: VNAS_HAS_IT },
        ])
      // Nor may another event take them.
      expect(await refusal(change(saved.id, { events: [held, event('without', vfr)] }))).toEqual([
        { path: 'events.1.flightPlan.rules', message: VNAS_HAS_IT },
      ])
    })

    it('may be cleared, once vNAS has a flight plan too, but not given again', async () => {
      const saved = await saveWith(event('without', vfr))
      await vnasGivesOne()

      const cleared = await change(saved.id, {
        events: [{ ...saved.events![0], flightPlan: empty }],
      })
      expect(cleared.events![0].flightPlan).toEqual(empty)
      expect(await refusal(change(saved.id, { events: saved.events }))).toEqual([
        { path: 'events.0.flightPlan.rules', message: VNAS_HAS_IT },
      ])
    })

    it('are copied with their scenario, unless vNAS has since given a flight plan', async () => {
      const saved = await saveWith(event('without', vfr))
      const duplicate = () => payload.duplicate({ collection: 'scenarios', id: saved.id, depth: 0 })

      expect((await duplicate()).events![0].flightPlan).toEqual(vfr)
      await vnasGivesOne()
      expect(await refusal(duplicate())).toEqual([
        { path: 'events.0.flightPlan.rules', message: VNAS_HAS_IT },
      ])
    })

    it('shows them where they can be given, or are held', () => {
      const aircraft = aircraftOf({
        aircraft: [plane('without', null), plane('with', plan)],
      } as never)

      expect(detailsShown('without', false, aircraft)).toBe('shown')
      expect(detailsShown('without', true, aircraft)).toBe('shown')
      expect(detailsShown('with', false, aircraft)).toBe('hidden')
      expect(detailsShown('with', true, aircraft)).toBe('unused')
      expect(detailsShown(null, false, aircraft)).toBe('hidden')
      expect(detailsShown(null, true, aircraft)).toBe('shown')
      expect(detailsShown('nowhere', false, aircraft)).toBe('hidden')
      expect(detailsShown('nowhere', true, aircraft)).toBe('shown')
      // The pick isn't read yet.
      expect(detailsShown('without', false, null)).toBe('hidden')
      expect(detailsShown('without', true, null)).toBe('shown')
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
    await eventFlightPlanMigration.down(args)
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
      // It makes the events' table as it was then; these bring the table to its present shape.
      await eventAircraftMigration.up(args)
      await eventFlightPlanMigration.up(args)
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

describe('the migration to flight plan details on events', () => {
  it('leaves existing events as they were, with none', async () => {
    const { drizzle } = payload.db as unknown as PostgresAdapter
    const { course: owner } = await course('X-TWR')
    const made = await payload.create({
      collection: 'scenarios',
      depth: 0,
      data: {
        course: owner.id,
        ...(await setup()),
        events: [
          { difficulty: 'hard', aircraft: 'nowhere', callsign: 'QQQ101', description: 'Calls.' },
          { difficulty: 'easy', description: 'Calls again.' },
        ],
      },
    })
    const args = { db: drizzle, payload, req: {} as PayloadRequest }

    await eventFlightPlanMigration.down(args)
    await eventFlightPlanMigration.up(args)

    const none = { rules: null, destination: null, altitude: null, route: null, remarks: null }
    const read = await payload.findByID({ collection: 'scenarios', id: made.id, depth: 0 })
    expect(read).toEqual(made)
    expect(read.events!.map(({ flightPlan }) => flightPlan)).toEqual([none, none])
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

  const plan = {
    rules: 'IFR',
    departure: 'KCMH',
    destination: 'KSDF',
    cruiseAltitude: 24000,
    cruiseSpeed: 400,
    route: 'MADEE UPPPP',
    remarks: 'INVENTED',
    aircraftType: 'E170/L',
  }
  /** In vNAS's order, which isn't their ids'; the removed one last, as the sync stores them. */
  const PLANES = [
    {
      vnasId: 'made-up-2',
      callsign: 'QQQ202',
      aircraftType: 'E170',
      difficulty: 'hard' as const,
      start: { type: 'Parking', parking: 'SPOT 902' },
      presetCommands: [{ id: 'made-up-command', command: 'SAY HELLO', timeOffset: 30 }],
      flightPlan: { ...plan, alternate: 'not in the contract' },
    },
    {
      vnasId: 'made-up-1',
      callsign: 'QQQ101',
      aircraftType: 'C172',
      difficulty: 'easy' as const,
    },
    {
      vnasId: 'made-up-0',
      callsign: 'QQQ303',
      aircraftType: 'A320',
      difficulty: 'medium' as const,
      removed: true,
    },
  ]
  const pickOf = (data: Partial<AtctrainerScenario> = {}) =>
    atctrainerScenario(payload, {
      name: 'Made-up push',
      vnasId: 'made-up-push',
      studentPosition: tower.id,
      aircraft: PLANES,
      ...data,
    })
  /** An event with what it is tied to; a tied one's callsign, type and difficulty are set on save. */
  const event = (
    aircraft: string | null,
    flightPlan?: NonNullable<Scenario['events']>[number]['flightPlan'],
  ) => ({ aircraft, difficulty: 'easy' as const, description: 'Calls.', flightPlan })
  const vfr = { rules: 'vfr' as const, destination: 'westbound', altitude: 4500 }

  it('are served in exactly this shape, with their ATCTrainer scenario’s aircraft', async () => {
    const { offered, scenarios } = await served({
      atctrainerScenario: (await pickOf({ airportCode: 'CMH' })).id,
      description: 'Three departures, flight plans filed.',
      events: [
        {
          difficulty: 'medium',
          callsign: 'QQQ909',
          aircraftType: 'A321',
          description: 'Asks for 5000.',
        },
        { difficulty: 'easy', description: 'TMU ground stop.' },
        event('made-up-2'),
        event('made-up-1', { ...vfr, remarks: 'Asks for flight following.' }),
      ],
    })

    expect(scenarios).toEqual([
      {
        id: offered.id,
        name: 'Made-up push',
        // vNAS's FAA code, not the ICAO one.
        airport: 'CMH',
        // Each position by its vNAS id.
        studentPosition: 'vnas-XYZ_TWR',
        teacherPosition: 'vnas-XYZ_83_CTR',
        description: 'Three departures, flight plans filed.',
        // In the scenario's order, an unset callsign or type as an empty string.
        events: [
          {
            id: offered.events![0].id,
            difficulty: 'medium',
            callsign: 'QQQ909',
            aircraftType: 'A321',
            description: 'Asks for 5000.',
            aircraft: null,
            flightPlan: null,
          },
          {
            id: offered.events![1].id,
            difficulty: 'easy',
            callsign: '',
            aircraftType: '',
            description: 'TMU ground stop.',
            aircraft: null,
            flightPlan: null,
          },
          {
            id: offered.events![2].id,
            difficulty: 'hard',
            callsign: 'QQQ202',
            aircraftType: 'E170',
            description: 'Calls.',
            aircraft: 'made-up-2',
            flightPlan: null,
          },
          {
            id: offered.events![3].id,
            difficulty: 'easy',
            callsign: 'QQQ101',
            aircraftType: 'C172',
            description: 'Calls.',
            aircraft: 'made-up-1',
            flightPlan: {
              rules: 'vfr',
              destination: 'westbound',
              altitude: 4500,
              route: '',
              remarks: 'Asks for flight following.',
            },
          },
        ],
        atctrainer: '',
        vnasId: 'made-up-push',
        removedFromVnas: false,
        aircraft: [
          {
            id: 'made-up-2',
            callsign: 'QQQ202',
            aircraftType: 'E170',
            difficulty: 'hard',
            removed: false,
            start: { type: 'Parking', parking: 'SPOT 902' },
            presetCommands: [{ command: 'SAY HELLO', timeOffset: 30 }],
            flightPlan: plan,
          },
          {
            id: 'made-up-1',
            callsign: 'QQQ101',
            aircraftType: 'C172',
            difficulty: 'easy',
            removed: false,
            start: null,
            presetCommands: [],
            flightPlan: null,
          },
          {
            id: 'made-up-0',
            callsign: 'QQQ303',
            aircraftType: 'A320',
            difficulty: 'medium',
            removed: true,
            start: null,
            presetCommands: [],
            flightPlan: null,
          },
        ],
        retired: false,
      },
    ])
  })

  it('serve an empty airport when vNAS names no primary one', async () => {
    const pick = await pickOf({ airportCode: null })
    const { scenarios } = await served({ atctrainerScenario: pick.id })

    expect(scenarios[0]).toMatchObject({ airport: '', vnasId: 'made-up-push' })
  })

  it('serve no vNAS id or aircraft without a pick, and the airport that was typed', async () => {
    const { scenarios } = await served({
      atctrainerScenario: null,
      retired: true,
      airport: 'KTYP',
      events: [event('made-up-1', vfr)],
    })

    expect(scenarios[0]).toMatchObject({
      airport: 'KTYP',
      atctrainer: '',
      vnasId: '',
      removedFromVnas: false,
      aircraft: [],
      events: [{ aircraft: 'made-up-1', flightPlan: null }],
    })
  })

  it('say that vNAS has removed their pick, and serve its last aircraft', async () => {
    const pick = await pickOf()
    await served({ atctrainerScenario: pick.id })
    await payload.update({
      collection: 'atctrainer-scenarios',
      id: pick.id,
      data: { removed: true },
    })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    const [scenario] = body.modules[0].lessonPlans[0].scenarios
    expect(scenario).toMatchObject({ vnasId: 'made-up-push', removedFromVnas: true })
    expect(scenario.aircraft).toHaveLength(3)
  })

  it('serve an event’s flight plan details only with their rules, on an aircraft vNAS gives no flight plan', async () => {
    const ifr = { rules: 'ifr' as const, route: 'MADEE UPPPP' }
    const { offered } = await served({
      atctrainerScenario: (await pickOf()).id,
      events: [
        event('made-up-1', ifr),
        event('made-up-0', vfr),
        event('made-up-1', vfr),
        // Kept, as an event's aircraft may leave the pick, but its aircraft is unknown.
        event('nowhere', vfr),
        event('made-up-1'),
        event(null),
        event('made-up-1'),
      ],
    })
    // As no save allows: details with no rules, details by hand, and a blank aircraft.
    const { pool } = payload.db as unknown as PostgresAdapter
    const change = (row: number, set: string) =>
      pool.query(`update "scenarios_events" set ${set} where "id" = $1`, [offered.events![row].id])
    await change(2, `"flight_plan_rules" = null`)
    await change(5, `"flight_plan_rules" = 'vfr'`)
    await change(6, `"aircraft" = ''`)

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    const unset = { destination: '', altitude: null, route: '', remarks: '' }
    expect(
      body.modules[0].lessonPlans[0].scenarios[0].events.map(
        ({ aircraft, flightPlan }: ScenarioEvent) => [aircraft, flightPlan],
      ),
    ).toEqual([
      ['made-up-1', { ...unset, ...ifr }],
      // A removed aircraft's last flight plan was none, too.
      ['made-up-0', { ...unset, ...vfr }],
      ['made-up-1', null],
      ['nowhere', null],
      ['made-up-1', null],
      [null, null],
      [null, null],
    ])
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
