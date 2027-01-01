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
import { owned, type Named, type NamingRecord } from './named-records'
import {
  childOf,
  childrenOf,
  readCenterRecords,
  textOf,
  type XmlElement,
  type XmlSource,
} from './xml'

/**
 * `ADAR.xml`, read for routes (routing decisions 0001, 0002, 0004, 0005). Each `ADARRecord` becomes
 * the values of an `adar` route. What is wrong with one is found here, as faults to list together. A
 * class or criteria the CMS lacks is not a fault (ict 0033).
 */

export type AdarRecord = NamingRecord & {
  /** The record's place among the file's records. */
  index: number
  adarId: string
  /** Null on a silent record, which has `silentRouteString` in its place. */
  routeString: string | null
  silentRouteString: string | null
  clearanceText: string | null
  lowerAltitude: number
  upperAltitude: number
  order: number
  autoRouteLimit: number | null
  departureContentCriteria: string[]
  destinationContentCriteria: string[]
  /** What is sent to the next center, in hundreds of feet as the file writes them. */
  transmittedAltitudes: {
    lowerAltitude: number
    upperAltitude: number
    transmittedAltitude: number
    transmittedAltitudeFix: string | null
  }[]
  faaComment: string
  /** Airport identifiers, upper-case, each once. */
  departures: string[]
  arrivals: string[]
}

export type AdarFault = {
  /** The record's place in the file, so faults can be listed in file order. */
  index: number
  message: string
}

export type AdarFile = {
  release: Release
  /** The center its header names, whose routes these are. */
  artcc: string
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
const ANY_AIRCRAFT = 'NATALL'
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

/** What is wrong with a record: a whole message, or a rule's problem, if there is one. */
export type Report = {
  fault: (message: string) => void
  problem: (message: string | true) => void
}

/**
 * The classes in every list of this name, each once, and whether it is excluded; `NATALL` included
 * is left out. `id` is the record's, or a line's within it.
 */
export function classesIn(
  element: XmlElement,
  list: string,
  id: string,
  { fault }: Report,
): (Named & { excluded: boolean })[] {
  const classes = new Map<string, Named & { excluded: boolean }>()
  for (const entry of childrenOf(element, list)) {
    const code = textOf(entry, 'AircraftClassCriteriaID')?.toUpperCase()
    if (!code) continue
    const excluded = textOf(entry, 'IsExcluded')?.toLowerCase() === 'true'
    if (code === ANY_AIRCRAFT && !excluded) continue
    if (code === ANY_AIRCRAFT || code === NO_AIRCRAFT) {
      fault(notAClassMessage(id, code, excluded))
      continue
    }
    const facility = textOf(entry, 'AircraftClassCriteriaFac')?.toUpperCase()
    if (!facility) fault(noFacilityMessage(id, 'class', code))
    else classes.set(`${owned(facility, code)} ${excluded}`, { facility, id: code, excluded })
  }
  return [...classes.values()]
}

/** A record's classes as it stores them: those it includes, and those it excludes. */
export function recordClassesIn(element: XmlElement, list: string, id: string, report: Report) {
  const classes = classesIn(element, list, id, report)
  const named = (wanted: boolean): Named[] =>
    classes
      .filter(({ excluded }) => excluded === wanted)
      .map(({ facility, id }) => ({ facility, id }))
  return { aircraftClasses: named(false), excludedAircraftClasses: named(true) }
}

/** The navigation requirements in every element of this name. */
export const navRequirementsIn = (
  record: XmlElement,
  name: string,
  recordId: string,
  { fault, problem }: Report,
): NamingRecord['navRequirements'] =>
  childrenOf(record, name).flatMap((requirement) => {
    const id = textOf(requirement, 'IERRCriteriaID')
    const facility = textOf(requirement, 'IERRFacility')?.toUpperCase()
    if (!id || !facility) {
      fault(
        id
          ? noFacilityMessage(recordId, 'criteria', id)
          : `Record ${recordId} has a navigation requirement that names no criteria.`,
      )
      return []
    }
    const priority = numberOf(textOf(requirement, 'RoutePriority'))
    if (priority !== null && !isWhole(priority)) problem(WHOLE_NUMBER_MESSAGE)
    return [{ criteria: { facility, id }, priority }]
  })

/** A record's route string or its silent one, whichever it has, and its clearance text. */
export function routeStringsIn(alphas: XmlElement | undefined, id: string, { fault }: Report) {
  const alpha = (name: string) => (alphas ? textOf(alphas, name) : null)
  const routeString = routeStringValue(alpha('RouteString')) as string | null
  const silentRouteString = routeStringValue(alpha('SilentRouteString')) as string | null
  if (!routeString && !silentRouteString) {
    fault(`Record ${id} has neither a route string nor a silent route string.`)
  }
  if (routeString && silentRouteString) {
    fault(`Record ${id} has both a route string and a silent route string.`)
  }
  return { routeString, silentRouteString, clearanceText: alpha('ClearanceSupportAlphas') }
}

/** The route strings in a record's list of content criteria. */
export const contentCriteriaIn = (
  record: XmlElement,
  list: 'DepartureContentCriteria' | 'DestinationContentCriteria',
): string[] =>
  childrenOf(record, list)
    .flatMap((each) => childrenOf(each, 'ContentCriteria'))
    .map((each) => routeStringValue(each.text) as string)
    .filter(Boolean)

/** The schema's highest altitude in hundreds of feet. */
const MAX_HUNDREDS = 999

const transmittedAltitudesIn = (
  record: XmlElement,
  id: string,
  { fault }: Report,
): AdarRecord['transmittedAltitudes'] =>
  childrenOf(record, 'SubstituteCoordinationData').map((element) => {
    const altitude = (name: string) => numberOf(textOf(element, name)) ?? NaN
    const altitudes = {
      lowerAltitude: altitude('LowerAltitude'),
      upperAltitude: altitude('UpperAltitude'),
      transmittedAltitude: altitude('TransmittedAltitude'),
    }
    if (
      !Object.values(altitudes).every((each) => isWhole(each) && each >= 0 && each <= MAX_HUNDREDS)
    ) {
      fault(
        `Record ${id} has a transmitted altitude, or altitudes it applies at, that can't be read.`,
      )
    }
    return { ...altitudes, transmittedAltitudeFix: textOf(element, 'TransmittedAltitudeFix') }
  })

export async function readAdar(source: XmlSource): Promise<AdarFile> {
  const records: AdarRecord[] = []
  const faults: AdarFault[] = []
  const airportIds = new Set<string>()
  const seen = new Set<string>()
  const repeated = new Set<string>()
  let index = -1

  const { release, artcc } = await readCenterRecords(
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
      const report = { fault, problem }
      const routeStrings = routeStringsIn(
        childOf(element, 'ADARAutoRouteAlphas') ?? element,
        adarId,
        report,
      )

      if (routeStrings.routeString) problem(routeStringProblem(routeStrings.routeString))
      // The order of the two is reported once, with the upper one.
      problem(altitudeProblem(lowerAltitude))
      problem(altitudeProblem(upperAltitude, { lower: lowerAltitude, upper: upperAltitude }))
      problem(orderProblem(order, undefined))
      problem(autoRouteLimit === null || isWhole(autoRouteLimit) ? true : WHOLE_NUMBER_MESSAGE)
      if (departures.length === 0) problem(DEPARTURE_MESSAGE)
      if (arrivals.length === 0) problem(ARRIVAL_MESSAGE)

      const classes = recordClassesIn(element, 'ADARACClassCriteriaList', adarId, report)
      const navRequirements = navRequirementsIn(element, 'ADARIERRCriteria', adarId, report)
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
        ...routeStrings,
        lowerAltitude: lowerAltitude ?? NaN,
        upperAltitude: upperAltitude ?? NaN,
        order: order ?? NaN,
        autoRouteLimit,
        departureContentCriteria: contentCriteriaIn(element, 'DepartureContentCriteria'),
        destinationContentCriteria: contentCriteriaIn(element, 'DestinationContentCriteria'),
        transmittedAltitudes: transmittedAltitudesIn(element, adarId, report),
        faaComment: textOf(element, 'UserComment') ?? '',
        departures,
        arrivals,
        ...classes,
        navRequirements,
      })
    },
  )

  return { release, artcc, records, faults, airportIds }
}
