import type { PayloadRequest } from 'payload'
import { sameValue } from '@/routing/edited-since-upload'
import { IERR_CRITERIA } from './adar'
import { context } from './adar-upload'
import type { AdrFile } from './adr'
import { fixKey, type AirwayRecord } from './airway'
import type { DpFile, ProcedureRecord } from './dp'
import type { RecordReport } from './form'

/**
 * The navigation data an upload supplies (ict 0020, 0023): `DP.xml`'s procedures and `Airway.xml`'s
 * airways. Nothing refers to these records. Their collections refuse every write through access, so
 * these are made below it.
 */

/** The `fixKey` of every fix the CMS holds. */
export async function storedFixKeys(req: PayloadRequest): Promise<Set<string>> {
  const { docs } = await req.payload.find({
    collection: 'fixes',
    pagination: false,
    depth: 0,
    select: { fixId: true, region: true },
    req,
    overrideAccess: true,
  })
  return new Set(docs.map(fixKey))
}

/**
 * Makes a collection hold just these records, matched on `keyOf`: one is created, or has every
 * field replaced where any differs, and a stored one that isn't among them is deleted. The stored
 * records are all read at once.
 */
async function writeRecords<Kept extends AirwayRecord | ProcedureRecord>(
  req: PayloadRequest,
  collection: 'airways' | 'departure-procedures',
  { kept, skipped }: { kept: Kept[]; skipped: number },
  keyOf: (record: Kept) => string,
  dryRun: boolean,
): Promise<RecordReport> {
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

export const writeProcedures = (req: PayloadRequest, file: DpFile, dryRun: boolean) =>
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
) => writeRecords(req, 'airways', { kept: airways, skipped }, ({ airwayId }) => airwayId, dryRun)

/** Whether any of a procedure's ERAM ids is the criteria an ADR holds as `rnav-departure`. */
const isRnav = (navCriteria: readonly string[] | null | undefined) =>
  (navCriteria ?? []).some((id) => IERR_CRITERIA[id.toUpperCase()] === 'rnav-departure')

/**
 * A note for each ADR and the procedure it names that don't agree on RNAV (ict 0021): ICT takes an
 * ADR with no such criteria as conventional. Judged on the ADRs and procedures as they are after
 * the upload: a file sent replaces every stored record, and the other is read from the CMS.
 */
export async function rnavNotes(
  req: PayloadRequest,
  adr: AdrFile | undefined,
  dp: DpFile | undefined,
): Promise<string[]> {
  if (!adr && !dp) return []
  const as = { pagination: false, depth: 0, req, overrideAccess: true } as const
  const procedures =
    dp?.procedures ??
    (
      await req.payload.find({
        collection: 'departure-procedures',
        select: { procedureId: true, navCriteria: true },
        ...as,
      })
    ).docs
  const adrs =
    adr?.records ??
    (
      await req.payload.find({
        collection: 'adrs',
        sort: 'adrId',
        select: { adrId: true, procedure: true, navRequirements: true },
        ...as,
      })
    ).docs

  const rnavOf = new Map(procedures.map((each) => [each.procedureId, isRnav(each.navCriteria)]))
  return adrs.flatMap(({ adrId, procedure, navRequirements }) => {
    const procedureHasIt = procedure ? rnavOf.get(procedure) : undefined
    const adrHasIt = (navRequirements ?? []).some(({ criteria }) => criteria === 'rnav-departure')
    if (procedureHasIt === undefined || procedureHasIt === adrHasIt) return []
    const which = adrHasIt ? 'the ADR' : 'the procedure'
    return [`ADR ${adrId} and procedure ${procedure} disagree on RNAV: ${which} has it.`]
  })
}
