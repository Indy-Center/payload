import { ValidationError, type PayloadRequest } from 'payload'
import type { Adr } from '@/payload-types'
import { sameValue } from '@/routing/edited-since-upload'
import { airportsNamed, context, ids, type Identifiers } from './adar-upload'
import type { AdarFault } from './adar'
import type { AdrFile, AdrRecord } from './adr'
import type { RecordReport } from './form'

/**
 * The adapted departure routes `ADR.xml` supplies (ict 0018, 0019). Matched on `adrId`: one in the
 * file is created or has every field replaced, and a stored one missing from the file is deleted.
 * Nothing points at an ADR. The collection refuses every write through access, so these are made
 * below it.
 */

const missingClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADR.xml.`
const undefinedClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which the CMS doesn't have and that ACCriteria.xml doesn't define.`
const unsupportedClassMessage = (id: string, code: string) =>
  `Record ${id} names aircraft class ${code}, which isn't a list of aircraft types or a list of carriers. Classes like that aren't supported yet.`

/**
 * The classes of the `ACCriteria.xml` sent with an ADR file, by code: those it defines, and of them
 * those a record may name (`kept`), one list of types or of carriers.
 */
export type ClassesInUpload = { kept: ReadonlySet<string>; defined: ReadonlySet<string> }

/**
 * A fault for each class a record names that the CMS lacks. A class is there if the CMS has it or
 * the upload's `ACCriteria.xml` brings it (routing 0009).
 */
async function lackingClassFaults(
  req: PayloadRequest,
  records: readonly AdrRecord[],
  classesInUpload: ClassesInUpload | undefined,
): Promise<AdarFault[]> {
  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    where: { code: { in: [...new Set(records.flatMap((record) => record.aircraftClasses))] } },
    pagination: false,
    depth: 0,
    select: { code: true },
    req,
    overrideAccess: true,
  })
  const have = new Set([...docs.map((doc) => doc.code), ...(classesInUpload?.kept ?? [])])
  const lacking = !classesInUpload
    ? missingClassMessage
    : (id: string, code: string) =>
        classesInUpload.defined.has(code)
          ? unsupportedClassMessage(id, code)
          : undefinedClassMessage(id, code)
  return records.flatMap(({ index, adrId, aircraftClasses }) =>
    aircraftClasses
      .filter((code) => !have.has(code))
      .map((code) => ({ index, message: lacking(adrId, code) })),
  )
}

/** The ids of the classes the records name; a placeholder for one a check hasn't written. */
async function classesNamed(
  req: PayloadRequest,
  records: readonly AdrRecord[],
): Promise<Identifiers> {
  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    pagination: false,
    select: { code: true },
    req,
    overrideAccess: true,
    depth: 0,
  })
  const classes: Identifiers = new Map(docs.map((doc) => [doc.code, doc.id]))
  for (const code of records.flatMap((record) => record.aircraftClasses)) {
    if (!classes.has(code)) classes.set(code, `new:${code}`)
  }
  return classes
}

/** The airports the records name. A crossing line's are kept as text and are not among them. */
export const airportsOfRecords = (file: AdrFile) =>
  new Set(file.records.flatMap((record) => record.airports))

/** Throws a refusal listing every fault the file shows, with the classes the CMS lacks. */
export async function refuseAdrFaults(
  req: PayloadRequest,
  file: AdrFile,
  classesInUpload: ClassesInUpload | undefined,
) {
  const faults = [...file.faults, ...(await lackingClassFaults(req, file.records, classesInUpload))]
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
