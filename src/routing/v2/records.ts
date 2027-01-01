import type { PayloadRequest } from 'payload'
import type { CenterFileKey } from '@/routing/adaptation/form'

/**
 * What the v2 `adars` and `adrs` reads share. The types are part of the contract with ICT: written
 * here, not taken from `payload-types`.
 */

/** The release a center's file was last uploaded from. */
export type CenterRelease = {
  artcc: string
  /** Null when the file did not state one. */
  version: string | null
  /** `YYYY-MM-DD` as the file states it; null when it did not. */
  date: string | null
}

/**
 * A class a record or crossing line names. `NATALL`, any aircraft, is not among them: a list with
 * none included means any aircraft but the excluded ones.
 */
export type ClassCriterion = {
  /**
   * Who owns the class. Null on one stored before the CMS kept it, until the next upload of the file
   * that gives it: `ACCriteria.xml` for a record's class, `ADR.xml` for a crossing line's.
   */
  facility: string | null
  id: string
  isExcluded: boolean
}

/** A navigation criteria a record requires. */
export type IerrCriterion = {
  facility: string
  /** As the file writes it. */
  id: string
  /** Null where the file has none. */
  routePriority: number | null
}

/** The release of each center that has uploaded this file, by center. */
export async function centerReleases(
  req: PayloadRequest,
  file: CenterFileKey,
): Promise<CenterRelease[]> {
  const { centerReleases } = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Past access, for the guarded reads (payload 0006).
    overrideAccess: true,
    depth: 0,
    select: { centerReleases: true },
    req,
  })
  return (centerReleases ?? [])
    .filter((entry) => entry.file === file)
    .map(({ artcc, releaseVersion, releaseDate }) => ({
      artcc,
      version: releaseVersion || null,
      date: releaseDate || null,
    }))
    .sort((a, b) => (a.artcc < b.artcc ? -1 : 1))
}

/** What `classCriteria` and `ierrCriteria` need of the rows a record names, for `populate`. */
export const NAMED = {
  'aircraft-classes': { facility: true, code: true },
  'nav-criteria': { facility: true, eramId: true },
} as const

/** A record's classes, populated: those it includes, then those it excludes. */
export function classCriteria(record: {
  aircraftClasses?: unknown[] | null
  excludedAircraftClasses?: unknown[] | null
}): ClassCriterion[] {
  const named = (classes: unknown[] | null | undefined, isExcluded: boolean) =>
    ((classes ?? []) as { facility?: string | null; code: string }[]).map(({ facility, code }) => ({
      facility: facility || null,
      id: code,
      isExcluded,
    }))
  return [...named(record.aircraftClasses, false), ...named(record.excludedAircraftClasses, true)]
}

/** A record's navigation requirements, each with its criteria populated. */
export const ierrCriteria = (
  requirements: readonly { criteria: unknown; priority?: number | null }[] | null | undefined,
): IerrCriterion[] =>
  (requirements ?? []).map(({ criteria, priority }) => {
    const { facility, eramId } = criteria as { facility: string; eramId: string }
    return { facility, id: eramId, routePriority: priority ?? null }
  })
