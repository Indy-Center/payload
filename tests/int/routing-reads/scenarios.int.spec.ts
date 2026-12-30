import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TOKEN as LIBRARY_TOKEN, resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

const TRAINING_TOKEN = 'test-training-token'
process.env.TRAINING_API_TOKEN = TRAINING_TOKEN

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const scenario = (vnasId: string, data: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'atctrainer-scenarios',
    data: {
      vnasId,
      name: vnasId,
      studentPositionVnasId: 'vnas-XYZ_GND',
      ...data,
    } as never,
  })

const aircraft = (vnasId: string, data: Record<string, unknown> = {}) => ({
  vnasId,
  callsign: 'QQQ101',
  aircraftType: 'B738',
  difficulty: 'easy',
  ...data,
})

const listed = () => readRouting(payload, '/routing/v1/scenarios')
const one = (id: string) => readRouting(payload, `/routing/v1/scenarios/${id}`)

describe.each(['/routing/v1/scenarios', '/routing/v1/scenarios/made-up'])('GET %s', (path) => {
  it('answers only ICT’s token', async () => {
    await scenario('made-up')

    for (const token of [null, 'wrong', LIBRARY_TOKEN, TRAINING_TOKEN]) {
      const { status, body } = await readRouting(payload, path, { token })
      expect({ status, body }).toEqual({ status: 401, body: { error: 'Unauthorized' } })
    }
    const { status, headers } = await readRouting(payload, path)
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toBe('private, no-store')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
  })
})

describe('GET /api/routing/v1/scenarios', () => {
  it('serves no scenarios before there are any', async () => {
    expect((await listed()).body).toEqual({ scenarios: [] })
  })

  it('serves every scenario by name, removed ones included, counting the aircraft not removed', async () => {
    // Ids and creation order both differ from the names' order.
    await scenario('made-up-1', {
      name: 'Invented Departures',
      airportCode: 'CMH',
      minimumRating: 'S1',
      aircraft: [aircraft('a1'), aircraft('a2'), aircraft('a3', { removed: true })],
    })
    await scenario('made-up-2', { name: 'Invented Enroute', removed: true })
    await scenario('made-up-3', { name: 'Invented Arrivals', airportCode: 'SDF' })

    expect((await listed()).body).toEqual({
      scenarios: [
        {
          id: 'made-up-3',
          name: 'Invented Arrivals',
          airport: 'SDF',
          studentPosition: 'vnas-XYZ_GND',
          minimumRating: null,
          removed: false,
          aircraftCount: 0,
        },
        {
          id: 'made-up-1',
          name: 'Invented Departures',
          airport: 'CMH',
          studentPosition: 'vnas-XYZ_GND',
          minimumRating: 'S1',
          removed: false,
          aircraftCount: 2,
        },
        {
          id: 'made-up-2',
          name: 'Invented Enroute',
          airport: null,
          studentPosition: 'vnas-XYZ_GND',
          minimumRating: null,
          removed: true,
          aircraftCount: 0,
        },
      ],
    })
  })
})

describe('GET /api/routing/v1/scenarios/:id', () => {
  const flightPlan = {
    rules: 'IFR',
    departure: 'KCMH',
    destination: 'KSDF',
    cruiseAltitude: 24000,
    cruiseSpeed: 400,
    route: 'MADEE UPPPP',
    remarks: 'INVENTED',
    aircraftType: 'B738/L',
  }

  it('serves the scenario with its aircraft in the stored order', async () => {
    const start = { type: 'Parking', parking: 'SPOT 901' }
    await scenario('made-up', {
      name: 'Invented Departures',
      airportCode: 'CMH',
      minimumRating: 'S1',
      aircraft: [
        aircraft('a2', {
          start,
          // What vNAS adds beyond the type is not passed on.
          presetCommands: [{ id: 'command-1', command: 'SAY HELLO', timeOffset: 30 }],
          flightPlan: { ...flightPlan, extra: 'not served' },
        }),
        aircraft('a1', { callsign: 'QQQ202', aircraftType: 'C172', difficulty: 'hard' }),
        aircraft('a3', { callsign: 'QQQ303', difficulty: 'medium', removed: true }),
      ],
    })

    const { status, body } = await one('made-up')

    expect(status).toBe(200)
    expect(body).toEqual({
      id: 'made-up',
      name: 'Invented Departures',
      airport: 'CMH',
      studentPosition: 'vnas-XYZ_GND',
      minimumRating: 'S1',
      removed: false,
      aircraft: [
        {
          id: 'a2',
          callsign: 'QQQ101',
          aircraftType: 'B738',
          difficulty: 'easy',
          removed: false,
          start,
          presetCommands: [{ command: 'SAY HELLO', timeOffset: 30 }],
          flightPlan,
        },
        {
          id: 'a1',
          callsign: 'QQQ202',
          aircraftType: 'C172',
          difficulty: 'hard',
          removed: false,
          start: null,
          presetCommands: [],
          flightPlan: null,
        },
        {
          id: 'a3',
          callsign: 'QQQ303',
          aircraftType: 'B738',
          difficulty: 'medium',
          removed: true,
          start: null,
          presetCommands: [],
          flightPlan: null,
        },
      ],
    })
  })

  it('serves a removed scenario with no airport and no aircraft', async () => {
    await scenario('made-up', { removed: true })

    expect((await one('made-up')).body).toMatchObject({
      airport: null,
      removed: true,
      aircraft: [],
    })
  })

  it('answers 404, with the headers of any other answer, for an id no scenario has', async () => {
    const stored = await scenario('made-up')

    // The CMS's own id is not vNAS's.
    for (const id of ['no-such', String(stored.id)]) {
      const { status, headers, body } = await one(id)

      expect(status).toBe(404)
      expect(body).toEqual({ errors: [{ message: 'No such scenario.' }] })
      expect(headers.get('cache-control')).toBe('private, no-store')
      expect(headers.get('x-content-type-options')).toBe('nosniff')
    }
  })
})
