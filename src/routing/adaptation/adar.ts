import {
  ARRIVAL_MESSAGE,
  DEPARTURE_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
  altitudeProblem,
  isWhole,
  navRequirementsProblem,
  orderProblem,
  routeStringProblem,
  routeStringValue,
} from '@/routing/route'
import type { Release } from './form'
import { owned, type Named } from './named-records'
import { childOf, childrenOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `ADAR.xml`, read for routes (routing decisions 0001, 0002, 0004, 0005). Each `ADARRecord` becomes
 * the values of an `adar` route. What is wrong with one is found here, as faults to list together. A
 * class or criteria the CMS lacks is not a fault (ict 0033).
 */

/** A criteria's `id` is as the file writes it. */
export type AdarNavRequirement = { criteria: Named; priority: number | null }

export type AdarRecord = {
  /** The record's place among the file's records. */
  index: number
  adarId: string
  routeString: string
  lowerAltitude: number
  upperAltitude: number
  order: number
  autoRouteLimit: number | null
  faaComment: string
  /** Airport identifiers, upper-case, each once. */
  departures: string[]
  arrivals: string[]
  /** The classes the record includes (`NATALL`, which names none, left out), each once. */
  aircraftClasses: Named[]
  excludedAircraftClasses: Named[]
  navRequirements: AdarNavRequirement[]
}

export type AdarFault = {
  /** The record's place in the file, so faults can be listed in file order. */
  index: number
  message: string
}

export type AdarFile = {
  release: Release
  records: AdarRecord[]
  /** Every fault the file shows on its own; the upload is refused if there is one. */
  faults: AdarFault[]
  /**
   * Every airport the file names, read before any filtering: one the CMS lacks is created with its
   * identifier alone (routing 0003).
   */
  airportIds: Set<string>
}

/** Any class that means "any aircraft": it adds no class to a route (0002). */
export const ANY_AIRCRAFT = 'NATALL'
const NO_AIRCRAFT = 'NATNONE'

export const missingRecordIdMessage = (index: number) => `Record ${index + 1} has no ADAR_ID.`
/** The files' schema requires the facility: without it there is no telling which one is meant. */
const noFacilityMessage = (id: string, kind: 'class' | 'criteria', named: string) =>
  `Record ${id} names ${kind} ${named} without its facility.`
/** Neither is a class the CMS can hold, and read as no class the record would fit any aircraft. */
const notAClassMessage = (id: string, code: string, excluded: boolean) =>
  `Record ${id} ${excluded ? 'excludes' : 'names'} ${code}, which the CMS can't store as a class.`
export const NO_ROUTES_MESSAGE = 'That ADAR.xml has no routes in it. Nothing was changed.'
export const repeatedIdMessage = (id: string) => `ADAR_ID ${id} appears twice.`

/** A number from an element's text; NaN where it isn't one, null where there is none. */
export const numberOf = (text: string | null) => (text === null ? null : Number(text))

/** The texts of every `AirportID` in every list of this name, upper-case and once each. */
export const airportsOf = (record: XmlElement, list: string) => [
  ...new Set(
    record.children
      .filter((child) => child.name === list)
      .flatMap((child) => child.children.filter((entry) => entry.name === 'AirportID'))
      .map((entry) => entry.text.trim().toUpperCase())
      .filter(Boolean),
  ),
]

export async function readAdar(source: XmlSource): Promise<AdarFile> {
  const records: AdarRecord[] = []
  const faults: AdarFault[] = []
  const airportIds = new Set<string>()
  const seen = new Set<string>()
  const repeated = new Set<string>()
  let index = -1

  const release = await readRecords(
    source,
    { root: 'ADAR_Records', kind: 'an ADAR file' },
    (element) => {
      if (element.name !== 'ADARRecord') return
      index += 1
      const at = index
      const fault = (message: string) => faults.push({ index: at, message })

      const adarId = textOf(element, 'ADAR_ID')
      const departures = airportsOf(element, 'ADARDepartureList')
      const arrivals = airportsOf(element, 'ADARArrivalList')
      for (const code of [...departures, ...arrivals]) airportIds.add(code)
      if (!adarId) {
        fault(missingRecordIdMessage(at))
        return
      }
      if (seen.has(adarId)) {
        if (!repeated.has(adarId)) fault(repeatedIdMessage(adarId))
        repeated.add(adarId)
        return
      }
      seen.add(adarId)
      const problem = (message: string | true) => {
        if (message !== true) fault(`Record ${adarId}: ${message}`)
      }

      const lowerAltitude = numberOf(textOf(element, 'LowerAltitude'))
      const upperAltitude = numberOf(textOf(element, 'UpperAltitude'))
      const order = numberOf(textOf(element, 'Order'))
      const autoRouteLimit = numberOf(textOf(element, 'AutoRouteLimit'))
      const routeString = routeStringValue(
        textOf(childOf(element, 'ADARAutoRouteAlphas') ?? element, 'RouteString') ?? '',
      ) as string

      problem(routeStringProblem(routeString))
      // The order of the two is reported once, with the upper one.
      problem(altitudeProblem(lowerAltitude))
      problem(altitudeProblem(upperAltitude, { lower: lowerAltitude, upper: upperAltitude }))
      problem(orderProblem(order, undefined))
      problem(autoRouteLimit === null || isWhole(autoRouteLimit) ? true : WHOLE_NUMBER_MESSAGE)
      if (departures.length === 0) problem(DEPARTURE_MESSAGE)
      if (arrivals.length === 0) problem(ARRIVAL_MESSAGE)

      const aircraftClasses = new Map<string, Named>()
      const excludedAircraftClasses = new Map<string, Named>()
      for (const list of childrenOf(element, 'ADARACClassCriteriaList')) {
        const id = textOf(list, 'AircraftClassCriteriaID')?.toUpperCase()
        if (!id) continue
        const excluded = textOf(list, 'IsExcluded')?.toLowerCase() === 'true'
        if (id === ANY_AIRCRAFT && !excluded) continue
        if (id === ANY_AIRCRAFT || id === NO_AIRCRAFT) {
          fault(notAClassMessage(adarId, id, excluded))
          continue
        }
        const facility = textOf(list, 'AircraftClassCriteriaFac')?.toUpperCase()
        if (!facility) fault(noFacilityMessage(adarId, 'class', id))
        else {
          const named = excluded ? excludedAircraftClasses : aircraftClasses
          named.set(owned(facility, id), { facility, id })
        }
      }

      const navRequirements: AdarNavRequirement[] = []
      for (const requirement of childrenOf(element, 'ADARIERRCriteria')) {
        const id = textOf(requirement, 'IERRCriteriaID')
        const facility = textOf(requirement, 'IERRFacility')?.toUpperCase()
        if (!id || !facility) {
          fault(
            id
              ? noFacilityMessage(adarId, 'criteria', id)
              : `Record ${adarId} has a navigation requirement that names no criteria.`,
          )
          continue
        }
        const priority = numberOf(textOf(requirement, 'RoutePriority'))
        if (priority !== null && !isWhole(priority)) problem(WHOLE_NUMBER_MESSAGE)
        navRequirements.push({ criteria: { facility, id }, priority })
      }
      problem(
        navRequirementsProblem(
          navRequirements.map(({ criteria: { facility, id } }) => ({
            criteria: owned(facility, id),
          })),
        ),
      )

      records.push({
        index: at,
        adarId,
        routeString,
        lowerAltitude: lowerAltitude ?? NaN,
        upperAltitude: upperAltitude ?? NaN,
        order: order ?? NaN,
        autoRouteLimit,
        faaComment: textOf(element, 'UserComment') ?? '',
        departures,
        arrivals,
        aircraftClasses: [...aircraftClasses.values()],
        excludedAircraftClasses: [...excludedAircraftClasses.values()],
        navRequirements,
      })
    },
  )

  return { release, records, faults, airportIds }
}
