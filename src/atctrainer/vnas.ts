/**
 * Reading ZID's ATCTrainer scenarios from vNAS. Public, no key: a list of summaries, then one
 * request a scenario, so the CMS reads them once a day and when a CMS admin syncs, and no other app
 * calls it.
 */
import { hasText } from '@/has-text'
import { fetchVnas, isObject, VnasUnusable } from '@/positions/vnas'
import {
  ATCTRAINER_DIFFICULTIES,
  type AtctrainerAircraft,
  type AtctrainerFlightPlan,
  type AtctrainerPresetCommand,
  type AtctrainerStart,
} from './aircraft'

const API = 'https://data-api.vnas.vatsim.net/api/training'
export const VNAS_SCENARIO_SUMMARIES_URL = `${API}/scenario-summaries/by-artcc/ZID`
export const vnasScenarioUrl = (id: string) => `${API}/scenarios/${encodeURIComponent(id)}`

/** How many scenarios are read from vNAS at once. */
const AT_ONCE = 4

/** One scenario as the CMS copies it from vNAS. */
export type VnasScenario = {
  vnasId: string
  name: string
  /** "S1"; on the summary only. Null when vNAS names none. */
  minimumRating: string | null
  /** vNAS's primary airport, an FAA code such as "CMH". Null when vNAS names none. */
  airportCode: string | null
  studentPositionVnasId: string
  /** In vNAS's order, none of them removed. */
  aircraft: AtctrainerAircraft[]
  /** The whole scenario as vNAS gave it. */
  raw: Record<string, unknown>
}

const unreadable = (scenario: string) =>
  new VnasUnusable(`vNAS's scenario ${scenario} can't be read.`)

/**
 * Fetches every scenario vNAS lists for ZID, or throws `VnasUnusable`. The whole answer is checked
 * before the sync writes anything.
 */
export async function fetchZidScenarios(): Promise<VnasScenario[]> {
  const summaries = await fetchVnas(VNAS_SCENARIO_SUMMARIES_URL)
  if (!Array.isArray(summaries))
    throw new VnasUnusable('vNAS answered unexpectedly: the scenario summaries are not a list.')
  // An empty list would mark every scenario removed: never what vNAS means.
  if (summaries.length === 0) throw new VnasUnusable('vNAS listed no scenarios for ZID.')

  const listed = summaries.map((summary: unknown) => {
    if (!isObject(summary) || !hasText(summary.id))
      throw unreadable(isObject(summary) && hasText(summary.name) ? summary.name : 'with no id')
    return {
      id: summary.id,
      minimumRating: hasText(summary.minimumRating) ? summary.minimumRating : null,
    }
  })

  const found: VnasScenario[] = new Array(listed.length)
  let next = 0
  const readInTurn = async () => {
    while (next < listed.length) {
      const index = next++
      const { id, minimumRating } = listed[index]
      try {
        found[index] = readScenario(await fetchVnas(vnasScenarioUrl(id)), id, minimumRating)
      } catch (error) {
        // The sync has failed: the others start no more reads.
        next = listed.length
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, readInTurn))
  return found
}

/** vNAS's answer for the scenario with this id, checked, or `VnasUnusable`. */
function readScenario(body: unknown, id: string, minimumRating: string | null): VnasScenario {
  if (!isObject(body)) throw unreadable(id)
  const { name, studentPositionId, primaryAirportId, aircraft } = body
  const shown = hasText(name) ? name : id
  if (
    // Another scenario's id is as unusable as none: this one's record would be lost under it.
    body.id !== id ||
    !hasText(name) ||
    !hasText(studentPositionId) ||
    !Array.isArray(aircraft)
  )
    throw unreadable(shown)
  return {
    vnasId: id,
    name,
    minimumRating,
    airportCode: hasText(primaryAirportId) ? primaryAirportId : null,
    studentPositionVnasId: studentPositionId,
    aircraft: aircraft.map((one) => readAircraft(one, name)),
    raw: body,
  }
}

function readAircraft(aircraft: unknown, scenario: string): AtctrainerAircraft {
  if (
    !isObject(aircraft) ||
    !hasText(aircraft.id) ||
    !hasText(aircraft.aircraftId) ||
    !hasText(aircraft.aircraftType)
  )
    throw unreadable(scenario)
  const difficulty = ATCTRAINER_DIFFICULTIES.find(
    (known) => known === String(aircraft.difficulty).toLowerCase(),
  )
  if (!difficulty)
    throw new VnasUnusable(
      `vNAS's scenario ${scenario} has a difficulty the CMS doesn't know: ${String(aircraft.difficulty ?? 'none')}.`,
    )
  return {
    vnasId: aircraft.id,
    callsign: aircraft.aircraftId,
    aircraftType: aircraft.aircraftType,
    difficulty,
    // As given: what is in them is vNAS's, and nothing here refuses it.
    start: (aircraft.startingConditions ?? null) as AtctrainerStart | null,
    presetCommands: (aircraft.presetCommands ?? []) as AtctrainerPresetCommand[],
    flightPlan: (aircraft.flightplan ?? null) as AtctrainerFlightPlan | null,
    removed: false,
  }
}
