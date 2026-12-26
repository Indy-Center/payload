import type { Release } from './form'
import {
  NotThatFile,
  childrenOf,
  readRecords,
  textOf,
  type XmlElement,
  type XmlSource,
} from './xml'

/**
 * `DP.xml`, read for the departure procedures ZID controls (ict 0020, 0023): every `DP_ROUTE` whose
 * `ControllingARTCCId` is `ZID`. The rest are skipped and counted, one with no `RouteId` among
 * them, and of two with one id the last wins.
 */

/** A fix as a route lists it: names repeat between regions. */
export type RouteFix = { fixId: string | null; region: string | null }

type Transition = { transitionId: string | null; fixes: RouteFix[] }

export type ProcedureRecord = {
  procedureId: string
  /** ERAM ids, as given. */
  navCriteria: string[]
  commonRoute: RouteFix[]
  airports: { airport: string | null; runwayTransitions: Transition[] }[]
  transitions: Transition[]
}

export type DpFile = {
  release: Release
  procedures: ProcedureRecord[]
  /** How many of the file's records are not kept. */
  skipped: number
}

/** The refusal of a navigation data file with no record to keep. */
export const nothingForZidMessage = (file: string) =>
  `That ${file} has nothing for ZID in it. Nothing was changed.`

/** The fixes in the elements of this name, in route order. */
export const routeFixesOf = (element: XmlElement, name: string): RouteFix[] =>
  childrenOf(element, name).map((fix) => ({
    fixId: textOf(fix, 'FixId'),
    region: textOf(fix, 'IcaoCode'),
  }))

/** A runway transition's fixes, whose elements the file spells its own way. */
const runwayFixesOf = (transition: XmlElement): RouteFix[] =>
  childrenOf(transition, 'RUNWAY_TRANSITION_FIX').map((fix) => ({
    fixId: textOf(fix, 'FixID'),
    region: textOf(fix, 'ICAOCode'),
  }))

const procedureOf = (record: XmlElement, procedureId: string): ProcedureRecord => ({
  procedureId,
  navCriteria: childrenOf(record, 'DP_IERR_CRITERIA').flatMap(
    (criteria) => textOf(criteria, 'IERRCriteriaID') ?? [],
  ),
  commonRoute: routeFixesOf(record, 'DP_COMMON_ROUTE'),
  airports: childrenOf(record, 'DP_AIRPORT').map((airport) => ({
    airport: textOf(airport, 'AirportId'),
    runwayTransitions: childrenOf(airport, 'RUNWAY_TRANSITION').map((transition) => ({
      transitionId: textOf(transition, 'TransitionId'),
      fixes: runwayFixesOf(transition),
    })),
  })),
  transitions: childrenOf(record, 'DP_TRANSITIONS').map((transition) => ({
    transitionId: textOf(transition, 'TransitionID'),
    fixes: routeFixesOf(transition, 'DP_TRANSITION_ROUTES'),
  })),
})

export async function readDp(source: XmlSource): Promise<DpFile> {
  const byId = new Map<string, ProcedureRecord>()
  let total = 0
  const release = await readRecords(source, { root: 'DP_Records', kind: 'a DP file' }, (record) => {
    if (record.name !== 'DP_ROUTE') return
    total += 1
    const procedureId = textOf(record, 'RouteId')
    if (!procedureId || textOf(record, 'ControllingARTCCId') !== 'ZID') return
    byId.set(procedureId, procedureOf(record, procedureId))
  })
  if (byId.size === 0) throw new NotThatFile(nothingForZidMessage('DP.xml'))
  return { release, procedures: [...byId.values()], skipped: total - byId.size }
}
