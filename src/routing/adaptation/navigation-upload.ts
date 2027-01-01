import type { PayloadRequest } from 'payload'
import type { Adr, User } from '@/payload-types'
import { keepsCenter } from '@/routing/access'
import { sameValue } from '@/routing/edited-since-upload'
import { databaseOf } from '@/stale-save'
import { context } from './adar-upload'
import type { AdrFile } from './adr'
import type { NavigationPart, RecordReport } from './form'
import {
  fixKey,
  type AirwayRecord,
  type ArrivalRecord,
  type FixRecord,
  type Kept,
  type NasrFile,
  type ProcedureRecord,
} from './nasr'

/**
 * The navigation data an upload supplies (ict 0020, 0024), all from the NASR bundle: departure
 * procedures, airways, fixes and arrival procedures. Nothing refers to these records. Their
 * collections refuse every write through access, so these are made below it.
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

/** How many new fixes one statement stores. */
export const fixInserts = { batchSize: 1000 }

/**
 * Stores new fixes in batches, in the request's transaction. The bundle has about 72,000, which take
 * minutes one `payload.create` at a time. This goes under Payload, which skips nothing: the
 * collection has no versions, no field kept in a table of its own, and no hook that a create runs.
 */
async function insertFixes(req: PayloadRequest, fixes: readonly FixRecord[]) {
  const { adapter, db, table } = await databaseOf(req, 'fixes')
  const now = Date.now()
  const updatedAt = new Date(now).toISOString()
  // `createdAt` is the only tie-break a Payload list has: fixes created at one moment would move
  // between its pages. Each has a millisecond of its own.
  const rows = fixes.map((fix, index) => ({
    ...fix,
    createdAt: new Date(now - fixes.length + index).toISOString(),
    updatedAt,
  }))
  for (let start = 0; start < rows.length; start += fixInserts.batchSize) {
    const values = rows.slice(start, start + fixInserts.batchSize)
    await adapter.insert({ db, tableName: table, values })
  }
}

/**
 * Makes a collection hold just these records, matched on `keyOf`: one is created, or has every
 * field replaced where any differs, and a stored one that isn't among them is deleted. The stored
 * records are all read at once. Each is written on its own, but for new fixes (`insertFixes`).
 * Answers the keys of those changed and removed.
 */
async function writeRecords<
  Item extends AirwayRecord | ProcedureRecord | FixRecord | ArrivalRecord,
>(
  req: PayloadRequest,
  collection: 'airways' | 'departure-procedures' | 'fixes' | 'arrival-procedures',
  { kept, skipped }: Kept<Item>,
  keyOf: (record: Item) => string,
  dryRun: boolean,
) {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs } = await req.payload.find({ collection, pagination: false, ...as })
  const stored = docs as unknown as (Item & { id: string })[]
  const byKey = new Map(stored.map((doc) => [keyOf(doc), doc]))
  const added: Item[] = []
  let unchanged = 0
  const changed: string[] = []

  for (const record of kept) {
    const key = keyOf(record)
    const existing = byKey.get(key)
    byKey.delete(key)
    if (!existing) {
      added.push(record)
    } else if (
      Object.entries(record).every(([name, value]) =>
        sameValue(existing[name as keyof Item], value),
      )
    ) {
      unchanged += 1
    } else {
      changed.push(key)
      if (!dryRun) await req.payload.update({ collection, id: existing.id, data: record, ...as })
    }
  }

  if (!dryRun) {
    if (collection === 'fixes') {
      await insertFixes(req, added as FixRecord[])
    } else {
      for (const data of added as Exclude<Item, FixRecord>[]) {
        await req.payload.create({ collection, data, ...as })
      }
    }
  }

  // What is left is no longer in the bundle, or no longer kept.
  const removed = [...byKey.keys()].sort()
  if (!dryRun) {
    for (const { id } of byKey.values()) await req.payload.delete({ collection, id, ...as })
  }
  return { added: added.length, changed, unchanged, editedByHand: [], removed, skipped }
}

/** A report with those changed and removed only counted, for a collection of hundreds or more. */
const counted = (report: Awaited<ReturnType<typeof writeRecords>>): RecordReport => ({
  ...report,
  changed: report.changed.length,
  removed: report.removed.length,
})

/**
 * Writes what the bundle supplies, procedures first, then airways, fixes and arrivals, and answers
 * what it did to each collection. There are thousands of fixes, and every arrival in the country is
 * kept, so those two are only counted.
 */
export async function writeNavigation(
  req: PayloadRequest,
  { procedures, airways, fixes, arrivals }: NasrFile,
  dryRun: boolean,
): Promise<Record<NavigationPart, RecordReport>> {
  const byProcedureId = ({ procedureId }: { procedureId: string }) => procedureId
  const departureProcedures = await writeRecords(
    req,
    'departure-procedures',
    procedures,
    byProcedureId,
    dryRun,
  )
  const airwayRecords = await writeRecords(
    req,
    'airways',
    airways,
    ({ airwayId }) => airwayId,
    dryRun,
  )
  const fixRecords = await writeRecords(req, 'fixes', fixes, fixKey, dryRun)
  const arrivalProcedures = await writeRecords(
    req,
    'arrival-procedures',
    arrivals,
    byProcedureId,
    dryRun,
  )
  return {
    fixes: counted(fixRecords),
    airways: airwayRecords,
    departureProcedures,
    arrivalProcedures: counted(arrivalProcedures),
  }
}

/** An ADR with the ids of the criteria it names, whichever facility's they are. */
type AdrAfter = Pick<Adr, 'adrId' | 'procedure'> & { criteria: string[] }

const adrsSent = ({ records }: AdrFile): AdrAfter[] =>
  records.map(({ adrId, procedure, navRequirements }) => ({
    adrId,
    procedure,
    criteria: navRequirements.map(({ criteria }) => criteria.id),
  }))

/**
 * The stored ADRs that are still there after the upload, of the centers the uploader keeps: an
 * `ADR.xml` sent replaces every one of its center's.
 */
async function adrsStaying(req: PayloadRequest, adr: AdrFile | undefined): Promise<AdrAfter[]> {
  const { docs } = await req.payload.find({
    collection: 'adrs',
    pagination: false,
    sort: 'adrId',
    select: { artcc: true, adrId: true, procedure: true, navRequirements: true },
    depth: 1,
    populate: { 'nav-criteria': { eramId: true } },
    req,
    overrideAccess: true,
  })
  return docs
    .filter(({ artcc }) => artcc !== adr?.artcc && keepsCenter(req.user as User, artcc))
    .map(({ adrId, procedure, navRequirements }) => ({
      adrId,
      procedure,
      criteria: (navRequirements ?? []).map(
        ({ criteria }) => (criteria as { eramId: string }).eramId,
      ),
    }))
}

/** The ids of the fixes ADRs name, as transition fixes and as their crossing lines' fixes. */
export const fixesOfAdrs = (
  adrs: readonly Pick<Adr, 'transitionFixes' | 'crossingLines'>[],
): string[] =>
  adrs
    .flatMap(({ transitionFixes, crossingLines }) => [
      ...(transitionFixes ?? []).map(({ fix }) => fix),
      ...(crossingLines ?? []).map(({ transitionFix }) => transitionFix),
    ])
    .flatMap((name) => name ?? [])

/**
 * A note of the fixes named that aren't among those stored; none where all are. A fix is named by
 * its id or by its name. A point ERAM gives as a bearing and distance from a fix (`LOZ013042`) is
 * in no bundle, so an ADR that names one always gets the note (ict 0024).
 */
export function notStoredNotes(
  names: readonly string[],
  stored: readonly { fixId: string; name?: string | null }[],
): string[] {
  const held = new Set(stored.flatMap(({ fixId, name }) => (name ? [fixId, name] : [fixId])))
  const missing = [...new Set(names)].filter((name) => !held.has(name)).sort()
  if (missing.length === 0) return []
  if (missing.length === 1) {
    return [
      `1 fix named here is not stored: ${missing[0]}. Upload the NASR bundle again to add it.`,
    ]
  }
  return [
    `${missing.length} fixes named here are not stored: ${missing.join(', ')}. Upload the NASR bundle again to add them.`,
  ]
}

/**
 * A note for each ADR and the procedure it names that don't agree on RNAV (ict 0021): ICT takes an
 * ADR with no such criteria as conventional. Judged on the ADRs and procedures as they are after
 * the upload: those sent, else those stored. An ADR whose procedure isn't one of them gets no
 * note: ERAM's numbers lag the FAA's. `adr` is the notes on the ADRs of the file sent, and
 * `procedures` those on the bundle's procedures, which the stored ADRs that stay are judged by too.
 */
export async function rnavNotes(
  req: PayloadRequest,
  adr: AdrFile | undefined,
  sent: readonly ProcedureRecord[] | undefined,
): Promise<{ adr: string[]; procedures: string[] }> {
  if (!adr && !sent) return { adr: [], procedures: [] }
  const procedures: readonly { procedureId: string; rnav?: boolean | null }[] =
    sent ??
    (
      await req.payload.find({
        collection: 'departure-procedures',
        pagination: false,
        select: { procedureId: true, rnav: true },
        depth: 0,
        req,
        overrideAccess: true,
      })
    ).docs
  const rnavOf = new Map(procedures.map(({ procedureId, rnav }) => [procedureId, rnav === true]))
  const noteOn = ({ adrId, procedure, criteria }: AdrAfter) => {
    const procedureHasIt = procedure ? rnavOf.get(procedure) : undefined
    const adrHasIt = criteria.some((id) => id.toUpperCase() === 'RNAV-DEPARTURE')
    if (procedureHasIt === undefined || procedureHasIt === adrHasIt) return []
    const which = adrHasIt ? 'the ADR' : 'the procedure'
    return [`ADR ${adrId} and procedure ${procedure} disagree on RNAV: ${which} has it.`]
  }

  const onFile = adr ? adrsSent(adr).flatMap(noteOn) : []
  if (!sent) return { adr: onFile, procedures: [] }
  const onStored = (await adrsStaying(req, adr)).flatMap(noteOn)
  return { adr: onFile, procedures: [...onFile, ...onStored] }
}
