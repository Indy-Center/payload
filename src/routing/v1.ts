import type { Where } from 'payload'
import { CENTER } from './adaptation/center'
import type { LeftOut } from './adaptation/form'

/**
 * What the v1 reads leave out. v1 stays as it was when the CMS stored only ZID's records: it serves
 * no other center's routes and ADRs (ict 0034), and a record of ZID's that its shape can't carry is
 * stored and not served there (ict 0033). The upload report counts those its shape can't carry,
 * whichever center's file it is; the reads and the report both judge them by what is here.
 */

/** The center whose records v1 serves. */
export const V1_CENTER = CENTER

/** The routes or ADRs that are that center's. */
export const ofV1Center = (): Where => ({ artcc: { equals: V1_CENTER } })

/** Why a class, a criteria or a record is left out, as the report words it, in its order. */
const REASONS = {
  silent: 'Silent',
  excludedClass: 'An excluded aircraft class',
  undefinedClass: 'An aircraft class no uploaded file defines',
  engineOrPerformance: 'An aircraft class with an engine or performance filter',
  typesAndCarriers: 'An aircraft class with both types and carriers, or with neither',
  undefinedCriteria: 'A navigation criteria no uploaded file defines',
  otherCriteria: "Another center's navigation criteria",
  excludedOnLine: 'A crossing line with an excluded aircraft class (the line alone)',
} as const

export type V1Gap = keyof typeof REASONS

export type ClassFilters = {
  facility?: string | null
  defined?: boolean | null
  types?: string[] | null
  carriers?: string[] | null
  engineTypes?: string[] | null
  performance?: object | null
}

/**
 * The types and carriers v1 serves for a class. Of a national class with types it has always served
 * the types alone.
 */
export function v1Filters({ facility, types, carriers }: ClassFilters) {
  const national = facility === 'NAT' && Boolean(types?.length)
  return { types: types ?? [], carriers: national ? [] : (carriers ?? []) }
}

/**
 * Why v1 can't carry a class, or null where it can. A v1 reader takes a flight as in the class by
 * its type or by its carrier, so one list of the two is all it reads right.
 */
export function classGap(filters: ClassFilters): V1Gap | null {
  if (!filters.defined) return 'undefinedClass'
  const limits = Object.values(filters.performance ?? {})
  if (filters.engineTypes?.length || limits.some((value) => value != null)) {
    return 'engineOrPerformance'
  }
  const { types, carriers } = v1Filters(filters)
  return types.length > 0 === carriers.length > 0 ? 'typesAndCarriers' : null
}

/** The criteria v1 has always served by id alone, whichever center's a record names. */
const KNOWN_BY_ID = new Set(['RNAV-DEPARTURE', 'RNAV-ARRIVAL', 'POINT-TO-POINT'])

/**
 * Why v1 can't carry a criteria, or null where it can. v1 names one by its id, and has only its own
 * center's.
 */
export function criteriaGap(criteria: {
  facility: string
  eramId: string
  defined?: boolean | null
}): V1Gap | null {
  if (!criteria.defined) return 'undefinedCriteria'
  return criteria.facility === V1_CENTER || KNOWN_BY_ID.has(criteria.eramId.toUpperCase())
    ? null
    : 'otherCriteria'
}

/** Why v1 can't carry a record, or null where it can: the first reason of several. */
export function recordGap({
  silent = false,
  excludesClass,
  classes,
  criteria,
}: {
  /** An ADAR's; v1 has a place for a silent ADR's route string. */
  silent?: boolean
  excludesClass: boolean
  /** The gap of each class it includes, and of each criteria it names. */
  classes: readonly (V1Gap | null)[]
  criteria: readonly (V1Gap | null)[]
}): V1Gap | null {
  if (silent) return 'silent'
  if (excludesClass) return 'excludedClass'
  return [...classes, ...criteria].find((gap) => gap !== null) ?? null
}

/** Whether a crossing line is left out. The classes it includes are codes, served as written. */
export const lineExcludes = ({
  classCriteria,
}: {
  classCriteria?: { excluded?: boolean | null }[] | null
}) => (classCriteria ?? []).some(({ excluded }) => excluded)

/** How many are left out for each reason, as a report's `leftOut`; nothing where none are. */
export function leftOutOf(gaps: readonly (V1Gap | null)[]): { leftOut?: LeftOut[] } {
  const leftOut = (Object.keys(REASONS) as V1Gap[])
    .map((gap) => ({ reason: REASONS[gap], count: gaps.filter((each) => each === gap).length }))
    .filter(({ count }) => count > 0)
  return leftOut.length > 0 ? { leftOut } : {}
}
