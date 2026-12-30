/**
 * An ATCTrainer scenario's aircraft as the CMS stores them (courseware decision 0081). Written by
 * hand, because the reads that serve them are typed by this and a json column's generated type says
 * nothing. Imports no server code, so the admin's components can use it too.
 */
import type { AtctrainerScenario } from '@/payload-types'

/** From the easiest to the hardest; vNAS writes each with a capital. */
export const ATCTRAINER_DIFFICULTIES = ['easy', 'medium', 'hard'] as const
export type AtctrainerDifficulty = (typeof ATCTRAINER_DIFFICULTIES)[number]

/**
 * vNAS's starting conditions, as given. The CMS checks nothing in them, and vNAS may add a type or
 * a field, so whoever shows one allows for a type it doesn't know.
 */
export type AtctrainerStart = {
  /** `Parking`, `OnRunway`, `FixOrFrd` or `Coordinates`. */
  type: string
  /** With `Parking`: the spot. */
  parking?: string
  /** With `OnRunway`: "5". */
  runway?: string
  /** With `FixOrFrd`: a fix, or a fix, radial and distance. */
  fix?: string
  [field: string]: unknown
}

/** A command ATCTrainer gives the aircraft by itself, as vNAS gives it. */
export type AtctrainerPresetCommand = { id: string; command: string; timeOffset: number }

/** An aircraft's flight plan, as vNAS gives it. */
export type AtctrainerFlightPlan = {
  /** `IFR` or `VFR`. */
  rules: string
  departure: string
  destination: string
  cruiseAltitude: number
  cruiseSpeed: number
  route: string
  remarks: string
  /** With its FAA equipment suffix: "B738/L". */
  aircraftType: string
}

/** One row of a scenario's `aircraft`. */
export type AtctrainerAircraft = {
  /** vNAS's own id for the aircraft, which stays with it when its callsign changes. */
  vnasId: string
  callsign: string
  aircraftType: string
  difficulty: AtctrainerDifficulty
  /** Null when vNAS gives none. */
  start: AtctrainerStart | null
  presetCommands: AtctrainerPresetCommand[]
  /** Null when vNAS gives none. */
  flightPlan: AtctrainerFlightPlan | null
  /** vNAS's scenario no longer has it; the rest is as it last was. */
  removed: boolean
}

/** An aircraft as another system is served it. A contract with its readers. */
export type ServedAircraft = {
  /** vNAS's id for the aircraft. */
  id: string
  callsign: string
  aircraftType: string
  difficulty: AtctrainerDifficulty
  removed: boolean
  /** vNAS's `startingConditions`, as given. */
  start: unknown
  presetCommands: { command: string; timeOffset: number }[]
  flightPlan: AtctrainerFlightPlan | null
}

/** Field by field, so nothing else vNAS gives, or the CMS comes to store, is passed on. */
export const servedAircraft = (aircraft: AtctrainerAircraft): ServedAircraft => ({
  id: aircraft.vnasId,
  callsign: aircraft.callsign,
  aircraftType: aircraft.aircraftType,
  difficulty: aircraft.difficulty,
  removed: aircraft.removed,
  start: aircraft.start,
  presetCommands: aircraft.presetCommands.map(({ command, timeOffset }) => ({
    command,
    timeOffset,
  })),
  flightPlan: aircraft.flightPlan && {
    rules: aircraft.flightPlan.rules,
    departure: aircraft.flightPlan.departure,
    destination: aircraft.flightPlan.destination,
    cruiseAltitude: aircraft.flightPlan.cruiseAltitude,
    cruiseSpeed: aircraft.flightPlan.cruiseSpeed,
    route: aircraft.flightPlan.route,
    remarks: aircraft.flightPlan.remarks,
    aircraftType: aircraft.flightPlan.aircraftType,
  },
})

/** A stored scenario's aircraft: those vNAS has, in its order, then the removed ones. */
export const aircraftOf = (scenario: Pick<AtctrainerScenario, 'aircraft'>): AtctrainerAircraft[] =>
  (scenario.aircraft ?? []).map((row) => ({
    vnasId: row.vnasId,
    callsign: row.callsign,
    aircraftType: row.aircraftType,
    difficulty: row.difficulty,
    start: (row.start ?? null) as AtctrainerStart | null,
    presetCommands: (row.presetCommands ?? []) as AtctrainerPresetCommand[],
    flightPlan: (row.flightPlan ?? null) as AtctrainerFlightPlan | null,
    removed: row.removed === true,
  }))
