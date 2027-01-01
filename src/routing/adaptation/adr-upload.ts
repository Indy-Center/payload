import { ValidationError, type PayloadRequest } from 'payload'
import type { Adr } from '@/payload-types'
import { sameValue } from '@/routing/edited-since-upload'
import { leftOutOf, lineExcludes, type V1Gap } from '@/routing/v1'
import { airportsNamed, context, ids, type Identifiers, type RecordsWritten } from './adar-upload'
import type { AdrFile, AdrRecord } from './adr'
import {
  gapOfRecord,
  holdAllNamed,
  namedValues,
  undefinedNotes,
  type HeldByCms,
  type Named,
} from './named-records'

/**
 * A center's adapted departure routes, as its `ADR.xml` supplies them (ict 0018, 0019). Matched on
 * `adrId` among that center's: one in the file is created or has every field replaced, and a stored
 * one missing from the file is deleted. Other centers' are never touched. An airport, class or
 * criteria a record names that the CMS lacks is made; a crossing line's are kept as the file writes
 * them, and make nothing, though a class no file defines is warned of.
 * Nothing points at an ADR. The collection refuses every write through access, so these are made
 * below it.
 */

/** The airports the records name. A crossing line's are kept as text and are not among them. */
export const airportsOfRecords = (file: AdrFile) =>
  new Set(file.records.flatMap((record) => record.airports))

/** The classes the record's crossing lines name, included or excluded. */
const lineClassesOf = (record: AdrRecord): Named[] =>
  record.crossingLines.flatMap(({ classCriteria }) =>
    classCriteria.map(({ facility, code }) => ({ facility, id: code })),
  )

/** Throws a refusal listing every fault the file shows, in its order. */
export function refuseAdrFaults({ faults }: AdrFile) {
  if (faults.length === 0) return
  throw new ValidationError({
    errors: faults.map(({ message }) => ({ path: 'ADR.xml', message })),
  })
}

/** A record as written to the collection: its airports, classes and criteria by id. */
function valuesOf(record: AdrRecord, airports: Identifiers, held: HeldByCms) {
  const { index: _index, ...fields } = record
  return {
    ...fields,
    airports: record.airports.map((code) => airports.get(code)!),
    ...namedValues(record, held),
  }
}

/** Whether a stored ADR already holds these values (the order of its relationships is not one). */
function sameAdr(stored: Adr, wanted: ReturnType<typeof valuesOf>) {
  const { airports, aircraftClasses, excludedAircraftClasses, ...fields } = wanted
  return (
    sameValue(ids(stored.airports), ids(airports)) &&
    sameValue(ids(stored.aircraftClasses), ids(aircraftClasses)) &&
    sameValue(ids(stored.excludedAircraftClasses), ids(excludedAircraftClasses)) &&
    Object.entries(fields).every(([name, value]) => sameValue(stored[name as keyof Adr], value))
  )
}

export async function writeAdrs(
  req: PayloadRequest,
  file: AdrFile,
  dryRun: boolean,
  /** Airport codes the earlier steps of this upload add, which a check hasn't written. */
  airportsAdded: ReadonlySet<string>,
  held: HeldByCms,
): Promise<RecordsWritten> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { airports, created } = await airportsNamed(
    req,
    airportsOfRecords(file),
    dryRun,
    airportsAdded,
  )
  await holdAllNamed(req, file.records, held, dryRun)

  const { docs: stored } = await req.payload.find({
    collection: 'adrs',
    where: { artcc: { equals: file.artcc } },
    pagination: false,
    sort: 'adrId',
    ...as,
  })
  const byAdrId = new Map(stored.map((doc) => [doc.adrId, doc]))
  const added: string[] = []
  const changed: string[] = []
  const unchanged: string[] = []
  const removed: string[] = []

  for (const record of file.records) {
    const { adrId } = record
    const existing = byAdrId.get(adrId)
    byAdrId.delete(adrId)
    const data = valuesOf(record, airports, held)
    if (!existing) {
      added.push(adrId)
      if (!dryRun) {
        await req.payload.create({
          collection: 'adrs',
          data: { ...data, artcc: file.artcc },
          ...as,
        })
      }
    } else if (sameAdr(existing, data)) {
      unchanged.push(adrId)
    } else {
      changed.push(adrId)
      if (!dryRun) await req.payload.update({ collection: 'adrs', id: existing.id, data, ...as })
    }
  }

  // What is left was not in the file.
  for (const [adrId, doc] of byAdrId) {
    removed.push(adrId)
    if (!dryRun) await req.payload.delete({ collection: 'adrs', id: doc.id, ...as })
  }

  const gaps = file.records.flatMap((record): (V1Gap | null)[] => {
    const gap = gapOfRecord(record, held)
    // A record left out whole takes its lines with it.
    if (gap) return [gap]
    return record.crossingLines.filter(lineExcludes).map(() => 'excludedOnLine')
  })
  return {
    records: { added, changed, unchanged, editedByHand: [], removed, skipped: 0 },
    airportsCreated: created,
    notes: file.records.flatMap((record) =>
      undefinedNotes(record.adrId, record, held, lineClassesOf(record)),
    ),
    ...leftOutOf(gaps),
  }
}
