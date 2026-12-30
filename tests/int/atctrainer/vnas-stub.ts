import { vi } from 'vitest'

/**
 * vNAS's ATCTrainer scenarios as its public API answers, all of it invented: two with an airport
 * and one, a center's, without.
 */

type StubAircraft = {
  id?: string
  aircraftId?: string
  aircraftType?: string
  difficulty?: string
  startingConditions?: Record<string, unknown>
  presetCommands?: { id: string; command: string; timeOffset: number }[]
  flightplan?: Record<string, unknown>
}

export type StubScenario = {
  id: string
  name?: string
  artccId: string
  /** On the summary only, as vNAS gives it. */
  minimumRating?: string
  studentPositionId?: string
  primaryAirportId?: string
  atc: unknown[]
  aircraft?: StubAircraft[]
}

const SCENARIOS: StubScenario[] = [
  {
    id: 'made-up-ground',
    name: 'Made-up Ground',
    artccId: 'ZID',
    minimumRating: 'S1',
    studentPositionId: 'vnas-XYZ_GND',
    primaryAirportId: 'CMH',
    atc: [],
    aircraft: [
      {
        id: 'made-up-ground-1',
        aircraftId: 'QQQ101',
        aircraftType: 'B738',
        difficulty: 'Easy',
        startingConditions: { type: 'Parking', parking: 'SPOT 901' },
        presetCommands: [{ id: 'made-up-command-1', command: 'SAY HELLO', timeOffset: 30 }],
        flightplan: {
          rules: 'IFR',
          departure: 'KCMH',
          destination: 'KSDF',
          cruiseAltitude: 24000,
          cruiseSpeed: 400,
          route: 'MADEE UPPPP',
          remarks: 'INVENTED',
          aircraftType: 'B738/L',
        },
      },
      {
        id: 'made-up-ground-2',
        aircraftId: 'QQQ202',
        aircraftType: 'C172',
        difficulty: 'Medium',
        startingConditions: { type: 'OnRunway', runway: '36' },
      },
      {
        id: 'made-up-ground-3',
        aircraftId: 'QQQ303',
        aircraftType: 'E170',
        difficulty: 'Hard',
        startingConditions: { type: 'FixOrFrd', fix: 'MADEE', altitude: 7000 },
        presetCommands: [],
      },
    ],
  },
  {
    id: 'made-up-approach',
    name: 'Made-up Approach',
    artccId: 'ZID',
    studentPositionId: 'vnas-XYZ_GND',
    primaryAirportId: 'KLEX',
    atc: [],
    aircraft: [],
  },
  {
    id: 'made-up-center',
    name: 'Made-up Center',
    artccId: 'ZID',
    studentPositionId: 'not-in-positions',
    atc: [],
    // A minus zero, which Postgres stores as zero: not a change on the next sync.
    aircraft: [
      {
        id: 'made-up-center-1',
        aircraftId: 'QQQ404',
        aircraftType: 'A320',
        difficulty: 'Easy',
        startingConditions: { type: 'Coordinates', heading: -0 },
      },
    ],
  },
]

/** A fresh copy of the invented scenarios, to change for a test. */
export const stubScenarios = (): StubScenario[] => structuredClone(SCENARIOS)

const API = 'https://data-api.vnas.vatsim.net/api/training'
export const SUMMARIES_URL = `${API}/scenario-summaries/by-artcc/ZID`
export const scenarioUrl = (id: string) => `${API}/scenarios/${id}`

/** `JSON.stringify` writes minus zero as 0; vNAS's own JSON may hold it. */
const jsonResponse = (body: unknown) =>
  new Response(
    JSON.stringify(body, (_, value) => (Object.is(value, -0) ? 'MINUS_ZERO' : value)).replaceAll(
      '"MINUS_ZERO"',
      '-0.0',
    ),
  )

/**
 * vNAS serves these scenarios from now on; no test reaches vNAS itself. `answers` replaces the
 * answer at an address.
 */
export function vnasServes(
  scenarios: StubScenario[],
  answers: Record<string, () => Response | Promise<Response>> = {},
) {
  vi.restoreAllMocks()
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (answers[url]) return answers[url]()
    if (url === SUMMARIES_URL)
      return jsonResponse(
        scenarios.map(({ id, name, artccId, minimumRating }) => ({
          id,
          name,
          artccId,
          minimumRating,
        })),
      )
    const scenario = scenarios.find(({ id }) => url === scenarioUrl(id))
    if (!scenario) throw new Error(`Unexpected fetch of ${url}`)
    return jsonResponse({ ...scenario, minimumRating: undefined })
  })
}
