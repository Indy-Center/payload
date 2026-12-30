import { createLocalReq, Forbidden, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncAtctrainerScenarios } from '@/atctrainer/sync'
import { inTransaction } from '@/courseware/edition-actions'
import type { User } from '@/payload-types'
import { VnasUnusable } from '@/positions/vnas'
import { position, resetDatabase, testPayload } from '../courseware/helpers'
import { scenarioUrl, stubScenarios, SUMMARIES_URL, vnasServes } from './vnas-stub'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const sync = async () => syncAtctrainerScenarios(await createLocalReq({}, payload))

async function stored() {
  const { docs } = await payload.find({
    collection: 'atctrainer-scenarios',
    pagination: false,
    depth: 0,
  })
  return docs
}
async function named(name: string) {
  const found = (await stored()).find((scenario) => scenario.name === name)
  if (!found) throw new Error(`No scenario ${name}`)
  return found
}

const NOTHING = { added: 0, changed: 0, removed: 0 }

describe('syncing ATCTrainer scenarios from vNAS', () => {
  it('adds each scenario with its aircraft, airport and student position', async () => {
    const cmh = await payload.create({
      collection: 'airports',
      data: { icao: 'KCMH', faa: 'CMH' },
    })
    const student = await position(payload, 'XYZ_GND')
    vnasServes(stubScenarios())
    const info = vi.spyOn(payload.logger, 'info')

    expect(await sync()).toEqual({ added: 3, changed: 0, removed: 0 })

    expect(info).toHaveBeenCalledWith(
      'ATCTrainer scenarios synced from vNAS: 3 added, 0 changed, 0 removed.',
    )
    // By name, the collection's own order.
    expect((await stored()).map(({ name }) => name)).toEqual([
      'Made-up Approach',
      'Made-up Center',
      'Made-up Ground',
    ])
    const ground = await named('Made-up Ground')
    expect(ground).toMatchObject({
      vnasId: 'made-up-ground',
      minimumRating: 'S1',
      airportCode: 'CMH',
      airport: cmh.id,
      studentPositionVnasId: 'vnas-XYZ_GND',
      studentPosition: student.id,
      removed: false,
      raw: { id: 'made-up-ground', artccId: 'ZID', atc: [] },
    })
    expect(ground.aircraft).toMatchObject([
      {
        vnasId: 'made-up-ground-1',
        callsign: 'QQQ101',
        aircraftType: 'B738',
        difficulty: 'easy',
        start: { type: 'Parking', parking: 'SPOT 901' },
        presetCommands: [{ id: 'made-up-command-1', command: 'SAY HELLO', timeOffset: 30 }],
        flightPlan: { rules: 'IFR', destination: 'KSDF', aircraftType: 'B738/L' },
        removed: false,
      },
      {
        callsign: 'QQQ202',
        difficulty: 'medium',
        start: { type: 'OnRunway', runway: '36' },
        presetCommands: [],
        flightPlan: null,
      },
      { callsign: 'QQQ303', difficulty: 'hard', presetCommands: [], flightPlan: null },
    ])
  })

  it('writes nothing when vNAS is as it was', async () => {
    const cmh = await payload.create({ collection: 'airports', data: { faa: 'CMH' } })
    const student = await position(payload, 'XYZ_GND')
    vnasServes(stubScenarios())
    await sync()
    // Linked, so the second sync compares both links.
    expect(await named('Made-up Ground')).toMatchObject({
      airport: cmh.id,
      studentPosition: student.id,
    })
    const before = await stored()

    expect(await sync()).toEqual(NOTHING)
    // `updatedAt` included.
    expect(await stored()).toEqual(before)
  })

  it('reads four scenarios at a time', async () => {
    const [ground] = stubScenarios()
    const many = Array.from({ length: 10 }, (_, n) => ({ ...ground, id: `made-up-${n}` }))
    let reading = 0
    let most = 0
    vnasServes(
      many,
      Object.fromEntries(
        many.map((scenario) => [
          scenarioUrl(scenario.id),
          async () => {
            most = Math.max(most, ++reading)
            await new Promise((resolve) => setTimeout(resolve, 5))
            reading--
            return Response.json(scenario)
          },
        ]),
      ),
    )

    expect(await sync()).toEqual({ added: 10, changed: 0, removed: 0 })
    expect(most).toBe(4)
  })

  it('rewrites a scenario vNAS renamed, and leaves the rest', async () => {
    vnasServes(stubScenarios())
    await sync()
    const before = await stored()
    const renamed = stubScenarios()
    renamed[0].name = 'Made-up Ground, Renamed'
    vnasServes(renamed)

    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect(await named('Made-up Ground, Renamed')).toMatchObject({
      id: before.find(({ vnasId }) => vnasId === 'made-up-ground')!.id,
      vnasId: 'made-up-ground',
    })
    expect(await named('Made-up Center')).toEqual(
      before.find(({ name }) => name === 'Made-up Center'),
    )
  })

  it("follows an aircraft's difficulty, a new aircraft and the minimum rating", async () => {
    vnasServes(stubScenarios())
    await sync()

    const harder = stubScenarios()
    harder[0].aircraft![0].difficulty = 'Hard'
    vnasServes(harder)
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect((await named('Made-up Ground')).aircraft![0].difficulty).toBe('hard')

    harder[0].aircraft!.push({
      id: 'made-up-ground-4',
      aircraftId: 'QQQ505',
      aircraftType: 'CRJ9',
      difficulty: 'Easy',
    })
    vnasServes(harder)
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect((await named('Made-up Ground')).aircraft!.map(({ callsign }) => callsign)).toEqual([
      'QQQ101',
      'QQQ202',
      'QQQ303',
      'QQQ505',
    ])

    // On the summary alone: the scenario itself is as it was.
    delete harder[0].minimumRating
    vnasServes(harder)
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect((await named('Made-up Ground')).minimumRating).toBeNull()
  })

  it('keeps an aircraft gone from its scenario, marked and last, and unmarks one that is back', async () => {
    vnasServes(stubScenarios())
    await sync()
    const without = stubScenarios()
    without[0].aircraft!.splice(0, 1)
    vnasServes(without)

    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    const { aircraft } = await named('Made-up Ground')
    expect(aircraft!.map(({ callsign, removed }) => [callsign, removed])).toEqual([
      ['QQQ202', false],
      ['QQQ303', false],
      ['QQQ101', true],
    ])
    expect(aircraft![2]).toMatchObject({
      vnasId: 'made-up-ground-1',
      aircraftType: 'B738',
      difficulty: 'easy',
      start: { type: 'Parking', parking: 'SPOT 901' },
      presetCommands: [{ command: 'SAY HELLO' }],
      flightPlan: { destination: 'KSDF' },
    })
    expect(await sync()).toEqual(NOTHING)

    // It stays through a later change to the scenario.
    without[0].name = 'Made-up Ground, Renamed'
    vnasServes(without)
    await sync()
    expect((await named('Made-up Ground, Renamed')).aircraft).toHaveLength(3)

    vnasServes(stubScenarios())
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect(
      (await named('Made-up Ground')).aircraft!.map(({ callsign, removed }) => [callsign, removed]),
    ).toEqual([
      ['QQQ101', false],
      ['QQQ202', false],
      ['QQQ303', false],
    ])
  })

  it('keeps a scenario gone from vNAS, marked, and unmarks one that is back', async () => {
    vnasServes(stubScenarios())
    await sync()
    const before = await named('Made-up Ground')
    vnasServes(stubScenarios().slice(1))

    expect(await sync()).toEqual({ added: 0, changed: 0, removed: 1 })
    expect(await named('Made-up Ground')).toEqual({
      ...before,
      removed: true,
      updatedAt: expect.any(String),
    })
    // Removed already: not again.
    expect(await sync()).toEqual(NOTHING)

    vnasServes(stubScenarios())
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect((await named('Made-up Ground')).removed).toBe(false)
    expect(await stored()).toHaveLength(3)
  })
})

describe("a scenario's airport", () => {
  it('is empty, with its code, where vNAS names none', async () => {
    vnasServes(stubScenarios())
    await sync()

    expect(await named('Made-up Center')).toMatchObject({ airportCode: null, airport: null })
  })

  it('is empty where no airport has the code, which is kept, until one does', async () => {
    vnasServes(stubScenarios())
    await sync()
    expect(await named('Made-up Ground')).toMatchObject({ airportCode: 'CMH', airport: null })

    const cmh = await payload.create({ collection: 'airports', data: { faa: 'CMH' } })
    expect(await sync()).toEqual({ added: 0, changed: 1, removed: 0 })
    expect((await named('Made-up Ground')).airport).toBe(cmh.id)
  })

  it('is matched on the FAA identifier before the ICAO one', async () => {
    const byFaa = await payload.create({ collection: 'airports', data: { faa: 'CMH' } })
    await payload.create({ collection: 'airports', data: { icao: 'CMH' } })
    vnasServes(stubScenarios())
    await sync()

    expect((await named('Made-up Ground')).airport).toBe(byFaa.id)
  })

  it('is matched on the ICAO identifier where no FAA one matches', async () => {
    const lex = await payload.create({
      collection: 'airports',
      data: { icao: 'KLEX', faa: 'LEX' },
    })
    vnasServes(stubScenarios())
    await sync()

    expect(await named('Made-up Approach')).toMatchObject({ airportCode: 'KLEX', airport: lex.id })
  })
})

describe("a scenario's student position", () => {
  it('is empty where Positions lacks it, its vNAS id kept, until Positions has it', async () => {
    vnasServes(stubScenarios())
    await sync()
    expect(await named('Made-up Ground')).toMatchObject({
      studentPositionVnasId: 'vnas-XYZ_GND',
      studentPosition: null,
    })

    // Retired or not.
    const student = await position(payload, 'XYZ_GND', { retired: true })
    expect(await sync()).toEqual({ added: 0, changed: 2, removed: 0 })
    expect((await named('Made-up Ground')).studentPosition).toBe(student.id)
  })
})

describe('a sync that fails', () => {
  const changed = () => {
    const scenarios = stubScenarios()
    scenarios[0].name = 'Made-up Ground, Renamed'
    return scenarios
  }

  it.each<[string, () => void, string]>([
    [
      'one scenario cannot be read',
      () =>
        vnasServes(changed(), {
          [scenarioUrl('made-up-center')]: () => new Response('Unavailable', { status: 503 }),
        }),
      'vNAS answered 503.',
    ],
    [
      'the summaries cannot be read',
      () =>
        vnasServes(changed(), {
          [SUMMARIES_URL]: () => {
            throw new TypeError('fetch failed')
          },
        }),
      'vNAS could not be reached: fetch failed',
    ],
    [
      'the summaries are not a list',
      () => vnasServes(changed(), { [SUMMARIES_URL]: () => Response.json({}) }),
      'vNAS answered unexpectedly: the scenario summaries are not a list.',
    ],
    ['vNAS lists none', () => vnasServes([]), 'vNAS listed no scenarios for ZID.'],
    [
      'a scenario has no name',
      () => {
        const scenarios = changed()
        delete scenarios[2].name
        vnasServes(scenarios)
      },
      "vNAS's scenario made-up-center can't be read.",
    ],
    [
      'a scenario has no student position',
      () => {
        const scenarios = changed()
        delete scenarios[2].studentPositionId
        vnasServes(scenarios)
      },
      "vNAS's scenario Made-up Center can't be read.",
    ],
    [
      'a scenario has no aircraft list',
      () => {
        const scenarios = changed()
        delete scenarios[2].aircraft
        vnasServes(scenarios)
      },
      "vNAS's scenario Made-up Center can't be read.",
    ],
    [
      'a scenario has no id',
      () =>
        vnasServes(changed(), {
          [scenarioUrl('made-up-center')]: () =>
            Response.json({ ...stubScenarios()[2], id: undefined }),
        }),
      "vNAS's scenario Made-up Center can't be read.",
    ],
    ...(['id', 'aircraftId', 'aircraftType'] as const).map(
      (field): [string, () => void, string] => [
        `an aircraft has no ${field}`,
        () => {
          const scenarios = changed()
          delete scenarios[2].aircraft![0][field]
          vnasServes(scenarios)
        },
        "vNAS's scenario Made-up Center can't be read.",
      ],
    ),
    [
      'an aircraft has a difficulty the CMS lacks',
      () => {
        const scenarios = changed()
        scenarios[2].aircraft![0].difficulty = 'Brutal'
        vnasServes(scenarios)
      },
      "vNAS's scenario Made-up Center has a difficulty the CMS doesn't know: Brutal.",
    ],
  ])('leaves every record as it was when %s', async (_, vnasAnswers, message) => {
    vnasServes(stubScenarios())
    await sync()
    const before = await stored()
    vnasAnswers()
    const error = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

    const failure = await sync().catch((thrown: unknown) => thrown)

    expect(failure).toBeInstanceOf(VnasUnusable)
    expect((failure as Error).message).toBe(message)
    expect(await stored()).toEqual(before)
    expect(error).toHaveBeenCalledWith(
      { err: failure },
      'ATCTrainer scenarios sync from vNAS failed; nothing changed.',
    )
  })

  it('leaves every record as it was when a write fails after others were made', async () => {
    vnasServes(stubScenarios())
    await sync()
    const before = await stored()
    // Changed ones are written first; then two new scenarios under one id, the second refused.
    const [ground, ...rest] = changed()
    const twin = { ...ground, id: 'made-up-twin' }
    vnasServes([ground, ...rest, twin, twin])
    vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

    await expect(sync()).rejects.toMatchObject({
      name: 'ValidationError',
      data: { errors: [{ path: 'vnasId', message: 'Value must be unique' }] },
    })

    expect(await stored()).toEqual(before)
  })

  it('leaves nothing behind when work in the same transaction fails after it', async () => {
    vnasServes(stubScenarios())
    const req = await createLocalReq({}, payload)

    await expect(
      inTransaction(req, async () => {
        await syncAtctrainerScenarios(req)
        throw new Error('later work failed')
      }),
    ).rejects.toThrow('later work failed')

    expect(await stored()).toEqual([])
  })
})

describe('ATCTrainer scenarios by hand', () => {
  const account = (email: string, roles: User['roles'] = []) =>
    payload.create({ collection: 'users', data: { email, password: 'example-password', roles } })
  const as = (user: User) => ({ user, overrideAccess: false })

  it('are read by every CMS account, and by nobody signed out', async () => {
    vnasServes(stubScenarios())
    await sync()
    const member = await account('member@example.com')

    const { docs } = await payload.find({ collection: 'atctrainer-scenarios', ...as(member) })
    expect(docs).toHaveLength(3)
    await expect(
      payload.find({ collection: 'atctrainer-scenarios', overrideAccess: false }),
    ).rejects.toThrow(Forbidden)
  })

  it('are never created, changed or deleted, even by the CMS admin', async () => {
    vnasServes(stubScenarios())
    await sync()
    const cmsAdmin = await account('cms-admin@example.com', ['cms:admin'])
    const before = await stored()
    const [{ id }] = before

    await expect(
      payload.create({
        collection: 'atctrainer-scenarios',
        data: { vnasId: 'typed', name: 'Typed', studentPositionVnasId: 'typed' },
        ...as(cmsAdmin),
      }),
    ).rejects.toThrow(Forbidden)
    await expect(
      payload.update({
        collection: 'atctrainer-scenarios',
        id,
        data: { name: 'Typed' },
        ...as(cmsAdmin),
      }),
    ).rejects.toThrow(Forbidden)
    await expect(
      payload.delete({ collection: 'atctrainer-scenarios', id, ...as(cmsAdmin) }),
    ).rejects.toThrow(Forbidden)
    expect(await stored()).toEqual(before)
  })
})
