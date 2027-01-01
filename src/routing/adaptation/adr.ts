import {
  NAV_CRITERIA,
  WHOLE_NUMBER_MESSAGE,
  altitudeProblem,
  isWhole,
  orderProblem,
  routeStringValue,
} from '@/routing/route'
import { ANY_AIRCRAFT, airportsOf, numberOf, type AdarFault } from './adar'
import { parseCoordinate } from './airport'
import type { Release } from './form'
import { childOf, childrenOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

type AdrNavRequirement = { criteria: (typeof NAV_CRITERIA)[number]; priority: number | null }

/** The IERR criteria the file may name, as the collection spells them (0005). */
const IERR_CRITERIA: Record<string, (typeof NAV_CRITERIA)[number]> = {
  'RNAV-DEPARTURE': 'rnav-departure',
  'RNAV-ARRIVAL': 'rnav-arrival',
  'POINT-TO-POINT': 'point-to-point',
}

const excludedClassMessage = (id: string, code: string) =>
  `Record ${id} excludes aircraft class ${code}. Excluded classes aren't supported yet.`
const unknownCriteriaMessage = (id: string, criteria: string) =>
  `Record ${id} has IERR criteria ${criteria}, which isn't one of RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT.`

/**
 * `ADR.xml`, read for adapted departure routes (ict 0018, 0019). Each `ADRRecord` becomes the
 * values of a record of the `adrs` collection, its airports and classes as codes. What the file
 * alone can show wrong is found here, as faults to list together; what needs the CMS (an aircraft
 * class it doesn't have) is found by the upload.
 */

export type AdrTransitionFix = {
  fix: string | null
  region: string | null
  kind: 'explicit' | 'implicit' | 'append'
  index: number | null
  procedure: string | null
}

export type AdrCrossingLine = {
  lineId: string | null
  transitionFix: string | null
  region: string | null
  distance: number | null
  lowerAltitude: number
  upperAltitude: number
  /** Airport identifiers, upper-case, each once. */
  airports: string[]
  /** Class codes (`NATALL` left out); the CMS may not have them. */
  aircraftClasses: string[]
  applicability: 'direct' | 'adapted' | 'direct-or-adapted'
  prefersLine: boolean
  /** Null where the line has no route list. */
  routeListKind: 'required' | 'prohibited' | null
  routeList: { type: string | null; routeId: string | null }[]
  points: { latitude: number; longitude: number }[]
}

export type AdrRecord = {
  /** The record's place among the file's records. */
  index: number
  adrId: string
  /** Airport identifiers, upper-case, each once. */
  airports: string[]
  lowerAltitude: number
  upperAltitude: number
  order: number
  autoRouteLimit: number | null
  /** Class codes the record names (`NATALL`, which names none, left out). */
  aircraftClasses: string[]
  navRequirements: AdrNavRequirement[]
  /** Null on a silent record, which has `silentRouteString` in its place. */
  routeString: string | null
  silentRouteString: string | null
  clearanceText: string | null
  procedure: string | null
  protectedAreaOverwrite: string | null
  contentCriteria: string[]
  faaComment: string
  transitionFixes: AdrTransitionFix[]
  crossingLines: AdrCrossingLine[]
}

export type AdrFile = {
  release: Release
  /** The records, to be written only where there are no faults. */
  records: AdrRecord[]
  /** Every fault the file shows on its own; the upload is refused if there is one. */
  faults: AdarFault[]
  /** What the file holds that isn't used, one line each; no reason to refuse it. */
  notes: string[]
  /**
   * Every airport the file names, its crossing lines' among them. Only those in the records'
   * `airports` are airports of the CMS; a line's are kept as text.
   */
  airportIds: Set<string>
}

const FIX_KINDS: Record<string, AdrTransitionFix['kind']> = {
  Explicit: 'explicit',
  Implicit: 'implicit',
  Append: 'append',
}
const APPLICABILITY: Record<string, AdrCrossingLine['applicability']> = {
  Direct_Route: 'direct',
  Adapted_Route: 'adapted',
  Direct_Or_Adapted_Route: 'direct-or-adapted',
}
const ROUTE_LIST_KINDS: Record<string, NonNullable<AdrCrossingLine['routeListKind']>> = {
  Required: 'required',
  Prohibited: 'prohibited',
}

const NO_ADRS_MESSAGE = 'That ADR.xml has no routes in it. Nothing was changed.'

const isTrue = (element: XmlElement, name: string) =>
  textOf(element, name)?.toLowerCase() === 'true'

/** The class codes in every list of this name, upper-case, with whether each is excluded. */
const classesOf = (element: XmlElement, list: string) =>
  childrenOf(element, list).flatMap((each) => {
    const code = textOf(each, 'AircraftClassCriteriaID')?.toUpperCase()
    return code ? [{ code, excluded: isTrue(each, 'IsExcluded') }] : []
  })

/** The codes that narrow a record or a line to some aircraft, each once. */
const narrowing = (classes: readonly { code: string }[]) => [
  ...new Set(classes.map(({ code }) => code).filter((code) => code !== ANY_AIRCRAFT)),
]

/** What a record's readers report to: a whole message, or a rule's problem, if there is one. */
type Report = { fault: (message: string) => void; problem: (message: string | true) => void }

const wholeProblem = (value: number | null) =>
  value === null || isWhole(value) ? true : WHOLE_NUMBER_MESSAGE

function altitudesOf(element: XmlElement, { problem }: Report) {
  const lower = numberOf(textOf(element, 'LowerAltitude'))
  const upper = numberOf(textOf(element, 'UpperAltitude'))
  // The order of the two is reported once, with the upper one.
  problem(altitudeProblem(lower))
  problem(altitudeProblem(upper, { lower, upper }))
  return { lowerAltitude: lower ?? NaN, upperAltitude: upper ?? NaN }
}

function transitionFixesOf(record: XmlElement, adrId: string, { fault, problem }: Report) {
  const elements = childrenOf(record, 'ADRTransitionFix')
  if (elements.length === 0) fault(`Record ${adrId} has no transition fix.`)
  return elements.flatMap((element): AdrTransitionFix[] => {
    const type = textOf(element, 'TFixType') ?? ''
    const kind = FIX_KINDS[type]
    if (!kind) {
      fault(`Record ${adrId} has a transition fix of type ${type}, which the CMS can't read.`)
      return []
    }
    const index = numberOf(textOf(element, 'TFixIndex'))
    problem(wholeProblem(index))
    return [
      {
        fix: textOf(element, 'FixName'),
        region: textOf(element, 'ICAOCode'),
        kind,
        index,
        procedure: textOf(element, 'TFixRoute'),
      },
    ]
  })
}

function pointsOf(line: XmlElement, where: string, { fault }: Report) {
  const elements = childrenOf(line, 'ADRLineCoordinates')
  const points = elements.flatMap((element) => {
    const latitude = parseCoordinate(textOf(element, 'Latitude'), 'latitude')
    const longitude = parseCoordinate(textOf(element, 'Longitude'), 'longitude')
    return latitude === null || longitude === null ? [] : [{ latitude, longitude }]
  })
  if (points.length < elements.length) {
    fault(`${where}: a point's latitude or longitude can't be read.`)
  }
  if (elements.length < 2) fault(`${where} has fewer than two points.`)
  return points
}

/** A crossing line; null where its applicability or route list is a kind the CMS doesn't have. */
function crossingLineOf(line: XmlElement, adrId: string, report: Report): AdrCrossingLine | null {
  const { fault, problem } = report
  const lineId = textOf(line, 'CrossingLineID')
  const where = `Record ${adrId}, line ${lineId ?? ''}`

  const altitudes = altitudesOf(line, report)
  const distance = numberOf(textOf(line, 'TransitionLineDistance'))
  // Required, unlike the other whole numbers here: the adrs read serves it as a number.
  problem(isWhole(distance) ? true : WHOLE_NUMBER_MESSAGE)

  const rule = childOf(line, 'CrossingLineApplicability')
  const type = (rule && textOf(rule, 'ApplicabilityType')) ?? ''
  const applicability = APPLICABILITY[type]
  if (!applicability) fault(`${where}: applicability ${type} isn't one the CMS can read.`)

  const list = rule && childOf(rule, 'RouteList')
  const listType = (list && textOf(list, 'RouteListType')) ?? ''
  const routeListKind = list ? ROUTE_LIST_KINDS[listType] : null
  if (routeListKind === undefined) {
    fault(`${where}: route list type ${listType} isn't one the CMS can read.`)
  }

  const points = pointsOf(line, where, report)
  if (!rule || !applicability || routeListKind === undefined) return null

  const transitionFix = childOf(line, 'ADRCrossingLineTransFix')
  return {
    lineId,
    transitionFix: transitionFix ? textOf(transitionFix, 'FixID') : null,
    region: transitionFix ? textOf(transitionFix, 'ICAOCode') : null,
    distance,
    ...altitudes,
    airports: airportsOf(line, 'ADRLineAirportList'),
    aircraftClasses: narrowing(classesOf(line, 'ADRLineACCCriteriaList')),
    applicability,
    prefersLine: isTrue(rule, 'PriorityInd'),
    routeListKind,
    routeList: (list ? childrenOf(list, 'RouteListEntry') : []).map((entry) => ({
      type: textOf(entry, 'RouteType'),
      routeId: textOf(entry, 'RouteID'),
    })),
    points,
  }
}

function navRequirementsOf(record: XmlElement, adrId: string, { fault, problem }: Report) {
  return childrenOf(record, 'ADRIERRCriteria').flatMap((element): AdrNavRequirement[] => {
    const id = textOf(element, 'IERRCriteriaID') ?? ''
    const criteria = IERR_CRITERIA[id.toUpperCase()]
    if (!criteria) {
      fault(unknownCriteriaMessage(adrId, id))
      return []
    }
    const priority = numberOf(textOf(element, 'RoutePriority'))
    problem(wholeProblem(priority))
    return [{ criteria, priority }]
  })
}

function adrOf(record: XmlElement, index: number, adrId: string, report: Report): AdrRecord {
  const { fault, problem } = report
  const alphas = childOf(record, 'ADRAutoRouteAlphas')
  const alpha = (name: string) => (alphas ? textOf(alphas, name) : null)
  const routeString = routeStringValue(alpha('RouteString')) as string | null
  const silentRouteString = routeStringValue(alpha('SilentRouteString')) as string | null
  if (!routeString && !silentRouteString) {
    fault(`Record ${adrId} has neither a route string nor a silent route string.`)
  }
  if (routeString && silentRouteString) {
    fault(`Record ${adrId} has both a route string and a silent route string.`)
  }

  const altitudes = altitudesOf(record, report)
  const order = numberOf(textOf(record, 'Order'))
  const autoRouteLimit = numberOf(textOf(record, 'AutoRouteLimit'))
  problem(orderProblem(order, undefined))
  problem(wholeProblem(autoRouteLimit))

  const airports = airportsOf(record, 'ADRAirportList')
  if (airports.length === 0) fault(`Record ${adrId} names no airport.`)

  const transitionFixes = transitionFixesOf(record, adrId, report)

  const classes = classesOf(record, 'ADRACClassCriteriaList')
  for (const { code, excluded } of classes) {
    if (excluded) fault(excludedClassMessage(adrId, code))
  }

  return {
    index,
    adrId,
    airports,
    ...altitudes,
    order: order ?? NaN,
    autoRouteLimit,
    aircraftClasses: narrowing(classes.filter(({ excluded }) => !excluded)),
    navRequirements: navRequirementsOf(record, adrId, report),
    routeString,
    silentRouteString,
    clearanceText: alpha('ClearanceSupportAlphas'),
    procedure: alpha('DP_ID'),
    protectedAreaOverwrite: alpha('ProtectedAreaOverwrite'),
    contentCriteria: childrenOf(record, 'DepartureContentCriteria')
      .flatMap((each) => childrenOf(each, 'ContentCriteria'))
      .map((each) => routeStringValue(each.text) as string)
      .filter(Boolean),
    faaComment: textOf(record, 'UserComment') ?? '',
    transitionFixes,
    crossingLines: childrenOf(record, 'ADRCrossingLine').flatMap(
      (line) => crossingLineOf(line, adrId, report) ?? [],
    ),
  }
}

export async function readAdr(source: XmlSource): Promise<AdrFile> {
  const records: AdrRecord[] = []
  const faults: AdarFault[] = []
  const notes: string[] = []
  const airportIds = new Set<string>()
  const seen = new Set<string>()
  const repeated = new Set<string>()
  let index = -1

  const release = await readRecords(
    source,
    { root: 'ADR_Records', kind: 'an ADR file' },
    (element) => {
      if (element.name !== 'ADRRecord') return
      index += 1
      const at = index
      const fault = (message: string) => {
        faults.push({ index: at, message })
      }

      for (const code of [
        ...airportsOf(element, 'ADRAirportList'),
        ...childrenOf(element, 'ADRCrossingLine').flatMap((line) =>
          airportsOf(line, 'ADRLineAirportList'),
        ),
      ]) {
        airportIds.add(code)
      }

      const adrId = textOf(element, 'ADR_ID')
      if (!adrId) {
        fault(`Record ${at + 1} has no ADR_ID.`)
        return
      }
      if (seen.has(adrId)) {
        if (!repeated.has(adrId)) fault(`ADR_ID ${adrId} appears twice.`)
        repeated.add(adrId)
        return
      }
      seen.add(adrId)

      const problem = (message: string | true) => {
        if (message !== true) fault(`Record ${adrId}: ${message}`)
      }
      const record = adrOf(element, at, adrId, { fault, problem })
      records.push(record)
      if (record.silentRouteString && record.clearanceText) {
        notes.push(
          `Record ${adrId} is silent and carries clearance text, which ICT doesn't use yet.`,
        )
      }
    },
  )

  // Written, a file with no records would remove every ADR, which no one sends it to do.
  if (records.length === 0 && faults.length === 0) {
    faults.push({ index: 0, message: NO_ADRS_MESSAGE })
  }

  return { release, records, faults, notes, airportIds }
}
