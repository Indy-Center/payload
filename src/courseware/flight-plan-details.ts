/**
 * The flight plan details an author writes on a scenario event whose aircraft vNAS gives no flight
 * plan, for the teacher to say on the radio (decision 0081). Imports no server code, so the form
 * and the server share it.
 */
import type { AtctrainerAircraft } from '@/atctrainer/aircraft'

export const DETAILS_NO_LONGER_USED =
  "ATCTrainer now has this aircraft's flight plan. These details are no longer used."

export type FlightPlanDetails = {
  /** Null only in a form or a refused save: details are stored with their rules. */
  rules: 'vfr' | 'ifr' | null
  destination: string
  /** In feet. */
  altitude: number | null
  route: string
  remarks: string
}

type Given = { [Name in keyof FlightPlanDetails]?: FlightPlanDetails[Name] | null }

/** The details an event holds, unset text as `''`; null when every one is blank. */
export function heldDetails(given: Given | null | undefined): FlightPlanDetails | null {
  const text = (value: string | null | undefined) => (value?.trim() ? value : '')
  const details = {
    rules: given?.rules || null,
    destination: text(given?.destination),
    altitude: given?.altitude ?? null,
    route: text(given?.route),
    remarks: text(given?.remarks),
  }
  return Object.values(details).some((value) => value !== null && value !== '') ? details : null
}

/**
 * How an event's form shows its details: where they can be given, its aircraft having no flight
 * plan from vNAS, and wherever it holds some, so that nothing a save is refused for is hidden.
 * `unused` are those held on an aircraft that has one. `aircraft` is the pick's, null until read.
 */
export function detailsShown(
  tiedTo: string | null | undefined,
  holdsDetails: boolean,
  aircraft: AtctrainerAircraft[] | null,
): 'hidden' | 'shown' | 'unused' {
  const tied = tiedTo ? aircraft?.find(({ vnasId }) => vnasId === tiedTo) : undefined
  if (holdsDetails) return tied?.flightPlan ? 'unused' : 'shown'
  return tied && !tied.flightPlan ? 'shown' : 'hidden'
}
