import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncAtctrainerScenarios } from '@/atctrainer/sync'
import { inTransaction } from '@/courseware/edition-actions'
import type { Position, Scenario } from '@/payload-types'
import { callEndpoint, position, resetDatabase, testPayload } from '../courseware/helpers'
import { stubScenarios, vnasServes } from './vnas-stub'

let payload: Payload
let ground: Position
let teacher: Position
let courseId: string

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  ground = await position(payload, 'XYZ_GND')
  teacher = await position(payload, 'XYZ_TWR')
  courseId = (
    await payload.create({ collection: 'courses', data: { code: 'X-GC', title: 'X-GC' } })
  ).id
  vnasServes(stubScenarios())
  await sync()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const sync = async () => syncAtctrainerScenarios(await createLocalReq({}, payload))

const EVENTS = [
  { aircraft: 'made-up-ground-1', description: 'Asks to taxi.' },
  { aircraft: 'made-up-ground-2', description: 'Asks to depart.' },
  {
    callsign: 'TYPED1',
    aircraftType: 'A321',
    difficulty: 'hard' as const,
    description: 'By hand.',
  },
  { aircraft: 'made-up-ground-1', description: 'Asks to return.' },
] as Scenario['events']

/** A course's scenario picking the stub's scenario with this vNAS id. */
async function picking(vnasId: string, events: Scenario['events'] = []) {
  const { docs } = await payload.find({
    collection: 'atctrainer-scenarios',
    where: { vnasId: { equals: vnasId } },
  })
  return payload.create({
    collection: 'scenarios',
    depth: 0,
    data: {
      course: courseId,
      atctrainerScenario: docs[0].id,
      name: 'Set from the pick',
      studentPosition: ground.id,
      teacherPosition: teacher.id,
      description: 'The author’s own.',
      events,
    },
  })
}

const read = (id: string) => payload.findByID({ collection: 'scenarios', id, depth: 0 })

describe('after a sync, a course’s scenarios', () => {
  it('follow a renamed pick and its changed aircraft, and keep a removed aircraft’s last values', async () => {
    const before = await picking('made-up-ground', EVENTS)
    const student = await position(payload, 'XYZ_DEL')
    const changed = stubScenarios()
    changed[0].name = 'Made-up Ground, Renamed'
    changed[0].primaryAirportId = undefined
    changed[0].studentPositionId = 'vnas-XYZ_DEL'
    changed[0].aircraft![0].difficulty = 'Hard'
    changed[0].aircraft![0].aircraftType = 'A320'
    changed[0].aircraft!.splice(1, 1)
    vnasServes(changed)

    await sync()

    const [first, second, byHand, fourth] = before.events!
    expect(await read(before.id)).toEqual({
      ...before,
      name: 'Made-up Ground, Renamed',
      airport: '',
      studentPosition: student.id,
      events: [
        { ...first, callsign: 'QQQ101', aircraftType: 'A320', difficulty: 'hard' },
        { ...second, callsign: 'QQQ202', aircraftType: 'C172', difficulty: 'medium' },
        byHand,
        { ...fourth, callsign: 'QQQ101', aircraftType: 'A320', difficulty: 'hard' },
      ],
      updatedAt: expect.any(String),
    })
  })

  it('keep an event’s flight plan details once vNAS has its aircraft’s flight plan, and still save', async () => {
    const flightPlan = {
      rules: 'vfr' as const,
      destination: 'westbound',
      altitude: 4500,
      route: null,
      remarks: 'Asks for flight following.',
    }
    const { id } = await picking('made-up-ground', [
      { aircraft: 'made-up-ground-2', description: 'Asks to depart.', flightPlan } as never,
    ])
    const changed = stubScenarios()
    changed[0].aircraft![1].difficulty = 'Hard'
    changed[0].aircraft![1].flightplan = changed[0].aircraft![0].flightplan
    vnasServes(changed)

    await sync()

    const after = await read(id)
    expect(after.events).toMatchObject([{ difficulty: 'hard', flightPlan }])
    const save = (events: Scenario['events']) =>
      payload.update({ collection: 'scenarios', id, depth: 0, data: { events } })
    expect((await save(after.events)).events).toEqual(after.events)
    const [event] = after.events!
    await expect(
      save([{ ...event, flightPlan: { ...flightPlan, altitude: 5500 } }]),
    ).rejects.toMatchObject({
      data: {
        errors: [
          {
            path: 'events.0.flightPlan.rules',
            message: "ATCTrainer already has this aircraft's flight plan.",
          },
        ],
      },
    })
  })

  it('are served to the course’s readers as the sync left their pick', async () => {
    const { id } = await picking('made-up-ground', [
      {
        aircraft: 'made-up-ground-2',
        description: 'Asks to depart.',
        flightPlan: { rules: 'vfr', destination: 'westbound' },
      } as never,
    ])
    const version = await payload.create({
      collection: 'course-versions',
      data: { course: courseId, number: 1, status: 'draft' },
    })
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: version.id, scenarios: [id] },
    })
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Ground', lessonPlans: [plan.id] }] },
    })
    const served = async () => {
      const { body } = await callEndpoint(payload, '/courseware/courses/X-GC/draft')
      return body.modules[0].lessonPlans[0].scenarios[0]
    }
    expect(await served()).toMatchObject({
      removedFromVnas: false,
      events: [{ flightPlan: { rules: 'vfr', destination: 'westbound' } }],
    })

    const changed = stubScenarios()
    const [first, second] = changed[0].aircraft!
    second.flightplan = first.flightplan
    changed[0].aircraft = [second, first]
    vnasServes(changed)
    await sync()

    const after = await served()
    expect(after.events).toMatchObject([{ aircraft: 'made-up-ground-2', flightPlan: null }])
    expect(after.aircraft).toMatchObject([
      { id: 'made-up-ground-2', removed: false, flightPlan: first.flightplan },
      { id: 'made-up-ground-1', removed: false },
      { id: 'made-up-ground-3', removed: true },
    ])

    vnasServes(changed.slice(1))
    await sync()
    expect(await served()).toMatchObject({
      name: 'Made-up Ground',
      vnasId: 'made-up-ground',
      removedFromVnas: true,
    })
  })

  it('are not written when in step already, another’s change included', async () => {
    const one = await picking('made-up-ground', EVENTS)
    const other = await picking('made-up-approach')
    const before = [await read(one.id), await read(other.id)]

    await sync()
    // `updatedAt` included.
    expect([await read(one.id), await read(other.id)]).toEqual(before)

    const changed = stubScenarios()
    changed[1].name = 'Made-up Approach, Renamed'
    vnasServes(changed)
    await sync()
    expect(await read(one.id)).toEqual(before[0])
    expect(await read(other.id)).toMatchObject({ name: 'Made-up Approach, Renamed' })
  })

  it('keep their values when their pick is removed, and still save', async () => {
    const before = await picking('made-up-ground', EVENTS)
    vnasServes(stubScenarios().slice(1))

    expect(await sync()).toMatchObject({ removed: 1 })

    expect(await read(before.id)).toEqual(before)
    expect(
      await payload.update({
        collection: 'scenarios',
        id: before.id,
        depth: 0,
        data: { description: 'Reworded.' },
      }),
    ).toEqual({ ...before, description: 'Reworded.', updatedAt: expect.any(String) })
  })

  it('take a removed pick’s last values where they were behind', async () => {
    const { id } = await picking('made-up-ground', EVENTS)
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query(`update "scenarios" set "name" = 'Behind' where "id" = $1`, [id])
    vnasServes(stubScenarios().slice(1))

    await sync()

    expect(await read(id)).toMatchObject({ name: 'Made-up Ground' })
  })

  it('keep their last student position when their pick is left with none, and follow the rest', async () => {
    const before = await picking('made-up-ground', EVENTS)
    const changed = stubScenarios()
    changed[0].name = 'Made-up Ground, Renamed'
    changed[0].primaryAirportId = 'LEX'
    changed[0].studentPositionId = 'not-in-positions'
    changed[0].aircraft![1].difficulty = 'Easy'
    vnasServes(changed)

    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })

    const after = await read(before.id)
    expect(after).toMatchObject({
      name: 'Made-up Ground, Renamed',
      airport: 'LEX',
      studentPosition: ground.id,
    })
    expect(after.events![1]).toMatchObject({ callsign: 'QQQ202', difficulty: 'easy' })
    // In step as far as it can be: not written again.
    await sync()
    expect(await read(before.id)).toEqual(after)
  })

  it('keep an event’s last values when its aircraft isn’t in the pick', async () => {
    const { id } = await picking('made-up-ground', [
      {
        aircraft: 'nowhere',
        callsign: 'TYPED1',
        aircraftType: 'A321',
        difficulty: 'hard',
        description: 'From another pick.',
      },
    ])
    const before = await read(id)

    await sync()

    expect(await read(id)).toEqual(before)
  })

  it('are left as they were, with the ATCTrainer scenarios, when the sync fails after writing them', async () => {
    const one = await picking('made-up-ground', EVENTS)
    const other = await picking('made-up-approach')
    const all = async () => [
      await read(one.id),
      await read(other.id),
      (await payload.find({ collection: 'atctrainer-scenarios', pagination: false, depth: 0 }))
        .docs,
    ]
    const before = await all()
    const changed = stubScenarios()
    changed[0].name = 'Made-up Ground, Renamed'
    changed[0].aircraft![0].difficulty = 'Hard'
    changed[1].name = 'Made-up Approach, Renamed'
    vnasServes(changed)
    vi.spyOn(payload.logger, 'error').mockImplementation(() => {})
    // The second course scenario's write fails, after the first's was made.
    const write = payload.db.updateOne.bind(payload.db)
    let writes = 0
    vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
      if (args.collection === 'scenarios' && ++writes === 2) throw new Error('write failed')
      return write(args)
    })

    await expect(sync()).rejects.toThrow('write failed')

    expect(writes).toBe(2)
    expect(await all()).toEqual(before)
  })

  it('keep what an author saves while the sync runs', async () => {
    const { id } = await picking('made-up-ground', EVENTS)
    const changed = stubScenarios()
    changed[0].name = 'Made-up Ground, Renamed'
    vnasServes(changed)
    const { pool } = payload.db as unknown as PostgresAdapter

    // The author's save, not yet committed, holds the scenario when the sync comes to write it.
    const author = await createLocalReq({}, payload)
    let syncing: Promise<unknown> = Promise.resolve()
    await inTransaction(author, async () => {
      await payload.update({
        collection: 'scenarios',
        id,
        data: { events: [{ difficulty: 'easy', description: 'Saved meanwhile.' }] },
        req: author,
      })
      syncing = sync()
      await vi.waitFor(async () => {
        const { rows } = await pool.query(
          `select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
        )
        expect(rows).not.toEqual([])
      }, 10_000)
    })
    await syncing

    const after = await read(id)
    expect(after.name).toBe('Made-up Ground, Renamed')
    expect(after.events).toMatchObject([{ description: 'Saved meanwhile.' }])
  })
})
