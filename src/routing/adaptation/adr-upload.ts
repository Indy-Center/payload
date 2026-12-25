import { ValidationError, type PayloadRequest } from 'payload'
import type { Adr } from '@/payload-types'
import { ADAPTATION_UPLOAD, sameValue } from '@/routing/edited-since-upload'
import {
  airportsNamed,
  classesNamed,
  ids,
  lackingClassFaults,
  type ClassesInUpload,
  type Identifiers,
} from './adar-upload'
import type { AdrFile, AdrRecord } from './adr'
import type { RecordReport } from './form'

/**
 * The adapted departure routes `ADR.xml` supplies (ict 0018, 0019). Matched on `adrId`: one in the
 * file is created or has every field replaced, and a stored one missing from the file is deleted.
 * Nothing points at an ADR. The collection refuses every write through access, so these are made
 * below it.
 */

const context = { [ADAPTATION_UPLOAD]: true }

const missingClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADR.xml.`

/** The airports the records name. A crossing line's are kept as text and are not among them. */
export const airportsOfRecords = (file: AdrFile) =>
  new Set(file.records.flatMap((record) => record.airports))

/** Throws a refusal listing every fault the file shows, with the classes the CMS lacks. */
export async function refuseAdrFaults(
  req: PayloadRequest,
  file: AdrFile,
  classesInUpload: ClassesInUpload | undefined,
) {
  const named = file.records.map(({ index, adrId, aircraftClasses }) => ({
    index,
    id: adrId,
    aircraftClasses,
  }))
  const faults = [
    ...file.faults,
    ...(await lackingClassFaults(req, named, classesInUpload, missingClassMessage)),
  ]
  if (faults.length === 0) return
  faults.sort((a, b) => a.index - b.index)
  throw new ValidationError({
    errors: faults.map(({ message }) => ({ path: 'ADR.xml', message })),
  })
}

/** A record as written to the collection: its airports and classes by id. */
function valuesOf(record: AdrRecord, airports: Identifiers, classes: Identifiers) {
  const { index: _index, ...fields } = record
  return {
    ...fields,
    airports: record.airports.map((code) => airports.get(code)!),
    aircraftClasses: record.aircraftClasses.map((code) => classes.get(code)!),
  }
}

/** Whether a stored ADR already holds these values (the order of its relationships is not one). */
function sameAdr(stored: Adr, wanted: ReturnType<typeof valuesOf>) {
  const { airports, aircraftClasses, ...fields } = wanted
  return (
    sameValue(ids(stored.airports), ids(airports)) &&
    sameValue(ids(stored.aircraftClasses), ids(aircraftClasses)) &&
    Object.entries(fields).every(([name, value]) => sameValue(stored[name as keyof Adr], value))
  )
}

export async function writeAdrs(
  req: PayloadRequest,
  file: AdrFile,
  dryRun: boolean,
  /** Airport codes the earlier steps of this upload add, which a check hasn't written. */
  airportsAdded: ReadonlySet<string>,
): Promise<{ records: RecordReport; airportsCreated: string[] }> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { airports, created } = await airportsNamed(
    req,
    airportsOfRecords(file),
    dryRun,
    airportsAdded,
  )
  const classes = await classesNamed(req, file.records)

  const { docs: stored } = await req.payload.find({
    collection: 'adrs',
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
    const data = valuesOf(record, airports, classes)
    if (!existing) {
      added.push(adrId)
      if (!dryRun) await req.payload.create({ collection: 'adrs', data, ...as })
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

  return {
    records: { added, changed, unchanged, editedByHand: [], removed, skipped: 0 },
    airportsCreated: created,
  }
}
