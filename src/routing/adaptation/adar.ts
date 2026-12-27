import {
  ARRIVAL_MESSAGE,
  DEPARTURE_MESSAGE,
  NAV_CRITERIA,
  WHOLE_NUMBER_MESSAGE,
  altitudeProblem,
  isWhole,
  navRequirementsProblem,
  orderProblem,
  routeStringProblem,
  routeStringValue,
} from '@/routing/route'
import type { Release } from './form'
import { childOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `ADAR.xml`, read for routes (routing decisions 0001, 0002, 0004, 0005). Each `ADARRecord` becomes
 * the values of an `adar` route. What the file alone can show wrong is found here, as faults to
 * list together; what needs the CMS (an aircraft class it doesn't have) is found by the upload.
 */

export type AdarNavRequirement = {
  criteria: (typeof NAV_CRITERIA)[number]
  priority: number | null
}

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
  /** Class codes the record names (`NATALL`, which names none, left out). */
  aircraftClasses: string[]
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

/** The IERR criteria the file may name, as the Routes collection spells them (0005). */
export const IERR_CRITERIA: Record<string, (typeof NAV_CRITERIA)[number]> = {
  'RNAV-DEPARTURE': 'rnav-departure',
  'RNAV-ARRIVAL': 'rnav-arrival',
  'POINT-TO-POINT': 'point-to-point',
}

/** Any class that means "any aircraft": it adds no class to a route (0002). */
export const ANY_AIRCRAFT = 'NATALL'

export const missingRecordIdMessage = (index: number) => `Record ${index + 1} has no ADAR_ID.`
export const missingClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADAR.xml.`
export const undefinedClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which the CMS doesn't have and that ACCriteria.xml doesn't define.`
export const unsupportedClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which isn't a list of aircraft types or a list of carriers. Classes like that aren't supported yet.`
export const excludedClassMessage = (id: string, code: string) =>
  `Record ${id} excludes aircraft class ${code}. Excluded classes aren't supported yet.`
export const unknownCriteriaMessage = (id: string, criteria: string) =>
  `Record ${id} has IERR criteria ${criteria}, which isn't one of RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT.`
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

      const aircraftClasses: string[] = []
      for (const list of element.children.filter(
        (child) => child.name === 'ADARACClassCriteriaList',
      )) {
        const code = textOf(list, 'AircraftClassCriteriaID')?.toUpperCase()
        if (!code) continue
        if (textOf(list, 'IsExcluded')?.toLowerCase() === 'true') {
          fault(excludedClassMessage(adarId, code))
        } else if (code !== ANY_AIRCRAFT && !aircraftClasses.includes(code)) {
          aircraftClasses.push(code)
        }
      }

      const navRequirements: AdarNavRequirement[] = []
      for (const criteria of element.children.filter(
        (child) => child.name === 'ADARIERRCriteria',
      )) {
        const id = textOf(criteria, 'IERRCriteriaID') ?? ''
        const known = IERR_CRITERIA[id.toUpperCase()]
        if (!known) {
          fault(unknownCriteriaMessage(adarId, id))
          continue
        }
        const priority = numberOf(textOf(criteria, 'RoutePriority'))
        if (priority !== null && !isWhole(priority)) problem(WHOLE_NUMBER_MESSAGE)
        navRequirements.push({ criteria: known, priority })
      }
      problem(navRequirementsProblem(navRequirements))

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
        aircraftClasses,
        navRequirements,
      })
    },
  )

  return { release, records, faults, airportIds }
}
