import type { PayloadRequest } from 'payload'
import type { Adr, DepartureProcedure } from '@/payload-types'
import { sameValue } from '@/routing/edited-since-upload'
import { IERR_CRITERIA } from './adar'
import { context } from './adar-upload'
import type { AdrFile } from './adr'
import { fixKey, type AirwayRecord } from './airway'
import type { DpFile, ProcedureRecord } from './dp'
import type { FixFile, FixRecord } from './fix'
import type { RecordReport } from './form'

/**
 * The navigation data an upload supplies (ict 0020, 0023): `DP.xml`'s procedures, `Airway.xml`'s
 * airways and `Fix.xml`'s fixes. Nothing refers to these records. Their collections refuse every
 * write through access, so these are made below it.
 */

/** The id, region and name of every fix the CMS holds. */
export async function storedFixes(req: PayloadRequest) {
  const { docs } = await req.payload.find({
    collection: 'fixes',
    pagination: false,
    depth: 0,
    select: { fixId: true, region: true, name: true },
    req,
    overrideAccess: true,
  })
  return docs
}

/**
 * Makes a collection hold just these records, matched on `keyOf`: one is created, or has every
 * field replaced where any differs, and a stored one that isn't among them is deleted. The stored
 * records are all read at once. Answers the keys of those changed and removed.
 */
async function writeRecords<Kept extends AirwayRecord | ProcedureRecord | FixRecord>(
  req: PayloadRequest,
  collection: 'airways' | 'departure-procedures' | 'fixes',
  { kept, skipped }: { kept: Kept[]; skipped: number },
  keyOf: (record: Kept) => string,
  dryRun: boolean,
) {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs } = await req.payload.find({ collection, pagination: false, ...as })
  const stored = docs as unknown as (Kept & { id: string })[]
  const byKey = new Map(stored.map((doc) => [keyOf(doc), doc]))
  let added = 0
  let unchanged = 0
  const changed: string[] = []

  for (const record of kept) {
    const key = keyOf(record)
    const existing = byKey.get(key)
    byKey.delete(key)
    if (!existing) {
      added += 1
      if (!dryRun) await req.payload.create({ collection, data: record, ...as })
    } else if (
      Object.entries(record).every(([name, value]) =>
        sameValue(existing[name as keyof Kept], value),
      )
    ) {
      unchanged += 1
    } else {
      changed.push(key)
      if (!dryRun) await req.payload.update({ collection, id: existing.id, data: record, ...as })
    }
  }

  // What is left is no longer in the file, or no longer kept.
  const removed = [...byKey.keys()].sort()
  if (!dryRun) {
    for (const { id } of byKey.values()) await req.payload.delete({ collection, id, ...as })
  }
  return { added, changed, unchanged, editedByHand: [], removed, skipped }
}

export const writeProcedures = (
  req: PayloadRequest,
  file: DpFile,
  dryRun: boolean,
): Promise<RecordReport> =>
  writeRecords(
    req,
    'departure-procedures',
    { kept: file.procedures, skipped: file.skipped },
    ({ procedureId }) => procedureId,
    dryRun,
  )

export const writeAirways = (
  req: PayloadRequest,
  { airways, skipped }: { airways: AirwayRecord[]; skipped: number },
  dryRun: boolean,
): Promise<RecordReport> =>
  writeRecords(req, 'airways', { kept: airways, skipped }, ({ airwayId }) => airwayId, dryRun)

/** There are thousands of fixes, so those changed and removed are only counted. */
export async function writeFixes(
  req: PayloadRequest,
  { fixes, skipped }: FixFile,
  dryRun: boolean,
): Promise<RecordReport> {
  const report = await writeRecords(req, 'fixes', { kept: fixes, skipped }, fixKey, dryRun)
  return { ...report, changed: report.changed.length, removed: report.removed.length }
}

type AdrAfter = Pick<
  Adr,
  'adrId' | 'procedure' | 'navRequirements' | 'transitionFixes' | 'crossingLines'
>

/** The ADRs as they are after the upload: an `ADR.xml` sent replaces every stored one. */
export async function adrsAfter(
  req: PayloadRequest,
  adr: AdrFile | undefined,
): Promise<AdrAfter[]> {
  if (adr) return adr.records
  const { docs } = await req.payload.find({
    collection: 'adrs',
    pagination: false,
    sort: 'adrId',
    select: {
      adrId: true,
      procedure: true,
      navRequirements: true,
      transitionFixes: true,
      crossingLines: true,
    },
    depth: 0,
    req,
    overrideAccess: true,
  })
  return docs
}

type ProcedureAfter = Pick<
  DepartureProcedure,
  'procedureId' | 'navCriteria' | 'commonRoute' | 'airports' | 'transitions'
>

/** The procedures as they are after the upload: a `DP.xml` sent replaces every stored one. */
export async function proceduresAfter(
  req: PayloadRequest,
  dp: DpFile | undefined,
): Promise<ProcedureAfter[]> {
  if (dp) return dp.procedures
  const { docs } = await req.payload.find({
    collection: 'departure-procedures',
    pagination: false,
    depth: 0,
    req,
    overrideAccess: true,
  })
  return docs
}

/** The ids of the fixes ADRs name, as transition fixes and as their crossing lines' fixes. */
export const fixesOfAdrs = (adrs: readonly AdrAfter[]): string[] =>
  adrs
    .flatMap(({ transitionFixes, crossingLines }) => [
      ...(transitionFixes ?? []).map(({ fix }) => fix),
      ...(crossingLines ?? []).map(({ transitionFix }) => transitionFix),
    ])
    .flatMap((name) => name ?? [])

/** The ids of the fixes procedures name, in their common routes and both kinds of transition. */
export const fixesOfProcedures = (procedures: readonly ProcedureAfter[]): string[] =>
  procedures
    .flatMap(({ commonRoute, airports, transitions }) => [
      ...(commonRoute ?? []),
      ...[
        ...(airports ?? []).flatMap(({ runwayTransitions }) => runwayTransitions ?? []),
        ...(transitions ?? []),
      ].flatMap(({ fixes }) => fixes ?? []),
    ])
    .flatMap(({ fixId }) => fixId ?? [])

/**
 * A note of the fixes named that aren't among those stored; none where all are. A fix is named by
 * its id or by its name: the two differ for a point given as a bearing and distance from a fix.
 */
export function notStoredNotes(
  names: readonly string[],
  stored: readonly { fixId: string; name?: string | null }[],
): string[] {
  const held = new Set(stored.flatMap(({ fixId, name }) => (name ? [fixId, name] : [fixId])))
  const missing = [...new Set(names)].filter((name) => !held.has(name)).sort()
  if (missing.length === 0) return []
  if (missing.length === 1) {
    return [`1 fix named here is not stored: ${missing[0]}. Upload Fix.xml again to add it.`]
  }
  return [
    `${missing.length} fixes named here are not stored: ${missing.join(', ')}. Upload Fix.xml again to add them.`,
  ]
}

/** Whether any of a procedure's ERAM ids is the criteria an ADR holds as `rnav-departure`. */
const isRnav = (navCriteria: readonly string[] | null | undefined) =>
  (navCriteria ?? []).some((id) => IERR_CRITERIA[id.toUpperCase()] === 'rnav-departure')

/**
 * A note for each ADR and the procedure it names that don't agree on RNAV (ict 0021): ICT takes an
 * ADR with no such criteria as conventional. Judged on the ADRs and procedures as they are after
 * the upload.
 */
export async function rnavNotes(
  req: PayloadRequest,
  adr: AdrFile | undefined,
  dp: DpFile | undefined,
): Promise<string[]> {
  if (!adr && !dp) return []
  const procedures = await proceduresAfter(req, dp)
  const adrs = await adrsAfter(req, adr)

  const rnavOf = new Map(procedures.map((each) => [each.procedureId, isRnav(each.navCriteria)]))
  return adrs.flatMap(({ adrId, procedure, navRequirements }) => {
    const procedureHasIt = procedure ? rnavOf.get(procedure) : undefined
    const adrHasIt = (navRequirements ?? []).some(({ criteria }) => criteria === 'rnav-departure')
    if (procedureHasIt === undefined || procedureHasIt === adrHasIt) return []
    const which = adrHasIt ? 'the ADR' : 'the procedure'
    return [`ADR ${adrId} and procedure ${procedure} disagree on RNAV: ${which} has it.`]
  })
}
