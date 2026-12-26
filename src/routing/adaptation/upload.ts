import { APIError, ValidationError, type Endpoint, type PayloadRequest } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { inTransaction } from '@/courseware/edition-actions'
import type { NavCriterion } from '@/payload-types'
import { ROUTING_EDITOR } from '@/routing/access'
import { airportCode } from '@/routing/airport'
import { ADAPTATION_UPLOAD } from '@/routing/edited-since-upload'
import { keptClasses, readAcCriteria, type AcCriteriaFile, type KeptClasses } from './accriteria'
import { readAdar, type AdarFile } from './adar'
import { refuseAdarFaults, writeRoutes } from './adar-upload'
import { readAdr, type AdrFile } from './adr'
import { airportsOfRecords, refuseAdrFaults, writeAdrs } from './adr-upload'
import { readAirports, type AirportFile } from './airport'
import { airwaysToKeep, fixKey, readAirways, type AirwayFile } from './airway'
import { readCdrs, type CdrFile } from './cdrs'
import { writeCdrs } from './cdrs-upload'
import { readDp, type DpFile } from './dp'
import { readFixes, type FixFile } from './fix'
import { readIerrCriteria, type IerrCriteriaFile } from './ierrcriteria'
import {
  ADAPTATION_ENDPOINTS,
  ADAPTATION_FILES,
  NO_FILE_MESSAGE,
  NOT_ALLOWED_MESSAGE,
  REQUEST_LIMIT_BYTES,
  REQUEST_TOO_LARGE_MESSAGE,
  sizeRefusal,
  type AdaptationFileKey,
  type AdaptationReport,
  type DetailsReport,
  type RecordReport,
  type Release,
} from './form'
import {
  adrsAfter,
  fixesOfAdrs,
  fixesOfProcedures,
  notStoredNotes,
  proceduresAfter,
  rnavNotes,
  storedFixes,
  writeAirways,
  writeFixes,
  writeProcedures,
} from './navigation-upload'
import { fillAirportDetails, fillAirportDetailsAfterUpload } from './ourairports'
import { NotThatFile, textChunks } from './xml'

/**
 * The adaptation upload (routing decision 0004). "Check" reads the chosen files and reports what an
 * upload would do, writing nothing; "Upload" writes it, in one transaction. The files are read in
 * memory and never stored. Every write carries the `ADAPTATION_UPLOAD` context flag and sets
 * `editedSinceUpload` false itself, so a record the upload wrote ends unmarked.
 */

type Parsed = {
  airport?: AirportFile
  accriteria?: AcCriteriaFile
  ierrcriteria?: IerrCriteriaFile
  adar?: AdarFile
  adr?: AdrFile
  dp?: DpFile
  airway?: AirwayFile
  fix?: FixFile
  cdrs?: CdrFile
}

/** The context every write of an upload carries, so the "edited since upload" hook lets it be. */
const context = { [ADAPTATION_UPLOAD]: true }

/**
 * Each chosen file, read; or a refusal naming every file that is not what it was sent as. Which
 * fixes are kept depends on the ADRs and procedures there will be, so `Fix.xml` is read after theirs.
 */
async function readFiles(req: PayloadRequest, form: FormData): Promise<Parsed> {
  const chosen = ADAPTATION_FILES.flatMap(({ key, name }) => {
    const entry = form.get(name)
    return entry instanceof Blob && entry.size > 0 ? [{ key, name, blob: entry }] : []
  })
  if (chosen.length === 0) throw new APIError(NO_FILE_MESSAGE, 400)
  const tooLarge = sizeRefusal(chosen.map(({ blob }) => blob.size))
  if (tooLarge) throw new APIError(tooLarge, 413)

  const parsed: Parsed = {}
  const faults: { path: string; message: string }[] = []
  for (const { key, name, blob } of chosen) {
    try {
      if (key === 'airport') parsed.airport = await readAirports(textChunks(blob))
      if (key === 'accriteria') parsed.accriteria = await readAcCriteria(textChunks(blob))
      if (key === 'ierrcriteria') parsed.ierrcriteria = await readIerrCriteria(textChunks(blob))
      if (key === 'adar') parsed.adar = await readAdar(textChunks(blob))
      if (key === 'adr') parsed.adr = await readAdr(textChunks(blob))
      if (key === 'dp') parsed.dp = await readDp(textChunks(blob))
      if (key === 'airway') parsed.airway = await readAirways(textChunks(blob))
      if (key === 'fix') {
        const named = new Set([
          ...fixesOfAdrs(await adrsAfter(req, parsed.adr)),
          ...fixesOfProcedures(await proceduresAfter(req, parsed.dp)),
        ])
        parsed.fix = await readFixes(textChunks(blob), named)
      }
      if (key === 'cdrs') parsed.cdrs = readCdrs(await blob.text())
    } catch (error) {
      if (!(error instanceof NotThatFile)) throw error
      faults.push({ path: name, message: error.message })
    }
  }
  if (faults.length) throw new ValidationError({ errors: faults })
  return parsed
}

const sorted = (list: readonly string[] | null | undefined) => [...(list ?? [])].sort()
const sameList = (a: readonly string[] | null | undefined, b: readonly string[]) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

/**
 * The classes of the file an upload keeps (routing 0009): the national ones, and any class an ADAR
 * or ADR record of this upload names (`named`) or whose code is already a class in the CMS.
 */
async function classesToKeep(
  req: PayloadRequest,
  file: AcCriteriaFile,
  named: readonly string[],
): Promise<KeptClasses> {
  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    pagination: false,
    depth: 0,
    select: { code: true },
    req,
    overrideAccess: true,
  })
  return keptClasses(file, new Set([...named, ...docs.map((doc) => doc.code)]))
}

/**
 * The kept classes: matched on code, a new one created with an empty label, an existing one's
 * types and carriers replaced and its label kept (routing 0002, 0004, 0009). No class is deleted,
 * whether hand-added or missing from the file. A class whose lists are unchanged but which is
 * marked as edited is written too, to clear the marker.
 */
async function writeAircraftClasses(
  req: PayloadRequest,
  file: KeptClasses,
  dryRun: boolean,
): Promise<RecordReport> {
  const as = { req, user: req.user, overrideAccess: false, depth: 0, context } as const
  const { docs: stored } = await req.payload.find({
    collection: 'aircraft-classes',
    where: { code: { in: file.classes.map(({ code }) => code) } },
    pagination: false,
    ...as,
  })
  const byCode = new Map(stored.map((doc) => [doc.code, doc]))
  const added: string[] = []
  const changed: string[] = []
  const unchanged: string[] = []
  const report: RecordReport = {
    added,
    changed,
    unchanged,
    editedByHand: [],
    skipped: file.skipped,
  }

  for (const { code, types, carriers } of file.classes) {
    const existing = byCode.get(code)
    if (!existing) {
      added.push(code)
      if (!dryRun) {
        await req.payload.create({
          collection: 'aircraft-classes',
          data: { code, label: '', types, carriers, editedSinceUpload: false },
          ...as,
        })
      }
      continue
    }
    const same = sameList(existing.types, types) && sameList(existing.carriers, carriers)
    if (same) unchanged.push(code)
    else {
      changed.push(code)
      if (existing.editedSinceUpload) report.editedByHand.push(code)
    }
    if (!dryRun && (!same || existing.editedSinceUpload)) {
      await req.payload.update({
        collection: 'aircraft-classes',
        id: existing.id,
        data: { types, carriers, editedSinceUpload: false },
        ...as,
      })
    }
  }
  return report
}

/** Coordinates are stored to six places; two values within a hair of each other are the same. */
const sameDegrees = (stored: number | null | undefined, given: number) =>
  stored != null && Math.abs(stored - given) < 1e-7

/**
 * The airports (routing decisions 0003, 0004). Kept: the file's records owned by `ZID`, and any
 * whose identifier is already an airport here (which includes every airport a route points at);
 * and any the ADAR and ADR files sent with it name (`named`, read before filtering); the rest are
 * skipped and counted. Matched on the identifier against `icao` or `faa`. A new
 * airport is created; an existing one has its identifier (the one the file gives), coordinates and
 * owning centre replaced and everything else kept. No airport is deleted. Only the kept records'
 * identifiers are compared with the stored airports, which are all read at once.
 */
async function writeAirports(
  req: PayloadRequest,
  file: AirportFile,
  dryRun: boolean,
  named: ReadonlySet<string>,
): Promise<RecordReport> {
  const as = { req, user: req.user, overrideAccess: false, depth: 0, context } as const
  const { docs: stored } = await req.payload.find({
    collection: 'airports',
    pagination: false,
    select: {
      icao: true,
      faa: true,
      latitude: true,
      longitude: true,
      artcc: true,
      editedSinceUpload: true,
    },
    ...as,
  })
  const byIdentifier = new Map<string, (typeof stored)[number]>()
  for (const doc of stored) {
    if (doc.faa) byIdentifier.set(doc.faa, doc)
    if (doc.icao) byIdentifier.set(doc.icao, doc)
  }

  const changed: string[] = []
  const report: RecordReport = { added: 0, changed, unchanged: 0, editedByHand: [], skipped: 0 }
  let added = 0
  let unchanged = 0
  for (const record of file.airports) {
    const existing = byIdentifier.get(record.id)
    if (!existing && record.artcc !== 'ZID' && !named.has(record.id)) {
      report.skipped += 1
      continue
    }
    const identifier = record.isIcao ? { icao: record.id } : { faa: record.id }
    const given = {
      ...identifier,
      artcc: record.artcc,
      // A coordinate the file doesn't give readably is left as it is.
      ...(record.latitude !== null && { latitude: record.latitude }),
      ...(record.longitude !== null && { longitude: record.longitude }),
    }

    if (!existing) {
      added += 1
      if (!dryRun) {
        await req.payload.create({
          collection: 'airports',
          data: { ...given, editedSinceUpload: false },
          ...as,
        })
      }
      continue
    }

    const same =
      (record.isIcao ? existing.icao : existing.faa) === record.id &&
      (existing.artcc ?? null) === record.artcc &&
      (record.latitude === null || sameDegrees(existing.latitude, record.latitude)) &&
      (record.longitude === null || sameDegrees(existing.longitude, record.longitude))
    if (same) unchanged += 1
    else {
      changed.push(airportCode(existing))
      if (existing.editedSinceUpload) report.editedByHand.push(airportCode(existing))
    }
    if (!dryRun && (!same || existing.editedSinceUpload)) {
      await req.payload.update({
        collection: 'airports',
        id: existing.id,
        data: { ...given, editedSinceUpload: false },
        ...as,
      })
    }
  }
  report.added = added
  report.unchanged = unchanged
  return report
}

/** Whether two lists of qualification rows say the same, in the same order. */
const sameQualifications = (
  stored: NavCriterion['qualifications'],
  given: IerrCriteriaFile['criteria'][number]['qualifications'],
) =>
  JSON.stringify(
    (stored ?? []).map(({ navClass, phase, level, method }) => [
      navClass ?? '',
      phase ?? '',
      level,
      method ?? '',
    ]),
  ) ===
  JSON.stringify(
    given.map(({ navClass, phase, level, method }) => [navClass, phase, level, method]),
  )

/**
 * The navigation criteria (ict 0017): matched on `eramId`, a new one created, a stored one's every
 * field replaced, and one the file no longer has deleted. Nothing points at one by relationship.
 * The collection refuses every write through access, so these are made below it.
 */
async function writeNavCriteria(
  req: PayloadRequest,
  file: IerrCriteriaFile,
  dryRun: boolean,
): Promise<RecordReport> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs: stored } = await req.payload.find({
    collection: 'nav-criteria',
    pagination: false,
    sort: 'eramId',
    ...as,
  })
  const byId = new Map(stored.map((doc) => [doc.eramId, doc]))
  const added: string[] = []
  const changed: string[] = []
  const unchanged: string[] = []
  const removed: string[] = []
  const report: RecordReport = {
    added,
    changed,
    unchanged,
    editedByHand: [],
    removed,
    skipped: file.skipped,
  }

  for (const record of file.criteria) {
    const existing = byId.get(record.eramId)
    byId.delete(record.eramId)
    if (!existing) {
      added.push(record.eramId)
      if (!dryRun) await req.payload.create({ collection: 'nav-criteria', data: record, ...as })
      continue
    }
    const same =
      existing.group === record.group &&
      sameList(existing.equipmentAnyOf, record.equipmentAnyOf) &&
      sameList(existing.equipmentAllOf, record.equipmentAllOf) &&
      sameList(existing.surveillanceAnyOf, record.surveillanceAnyOf) &&
      existing.qualificationJoin === record.qualificationJoin &&
      sameQualifications(existing.qualifications, record.qualifications)
    if (same) {
      unchanged.push(record.eramId)
      continue
    }
    changed.push(record.eramId)
    if (!dryRun) {
      await req.payload.update({ collection: 'nav-criteria', id: existing.id, data: record, ...as })
    }
  }

  // What is left was not in the file.
  for (const [eramId, doc] of byId) {
    removed.push(eramId)
    if (!dryRun) await req.payload.delete({ collection: 'nav-criteria', id: doc.id, ...as })
  }
  return report
}

/** Records in the `adaptation-data` Global the release a file was uploaded from. */
async function recordRelease(req: PayloadRequest, key: AdaptationFileKey, release: Release) {
  await req.payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      [key]: {
        releaseVersion: release.version,
        releaseDate: release.date,
        uploadedAt: new Date().toISOString(),
        uploadedBy: req.user?.id ?? null,
      },
    },
    depth: 0,
    req,
    // Only an upload writes it: nobody may through the API.
    overrideAccess: true,
    context,
  })
}

function requireEditor(req: PayloadRequest) {
  if (!mayActAs(req.user as RoleHolder, ROUTING_EDITOR)) {
    throw new APIError(NOT_ALLOWED_MESSAGE, 403)
  }
}

/**
 * Checks or runs an upload of the form, as the signed-in person. Only a routing editor (or the CMS
 * admin) may; anyone else is refused before the form is read. Files are processed in the order of
 * `ADAPTATION_FILES` (0004).
 */
export async function adaptationUpload(
  req: PayloadRequest,
  { dryRun }: { dryRun: boolean },
): Promise<AdaptationReport> {
  requireEditor(req)
  // The limit is ours: Payload sets none for a custom endpoint. A request that names its size is
  // refused before it is read; every request is then held to the sizes of its files.
  if (Number(req.headers.get('content-length')) > REQUEST_LIMIT_BYTES) {
    throw new APIError(REQUEST_TOO_LARGE_MESSAGE, 413)
  }
  const form = await req.formData?.().catch(() => null)
  if (!form) throw new APIError(NO_FILE_MESSAGE, 400)

  const parsed = await readFiles(req, form)
  if (parsed.ierrcriteria?.faults.length) {
    throw new ValidationError({
      errors: parsed.ierrcriteria.faults.map((message) => ({ path: 'IERRCriteria.xml', message })),
    })
  }
  // The airports the ADAR and ADR files name are read before the airports are filtered, because the
  // airports upload keeps any airport a route names (routing 0003); their faults are all found
  // before anything is written.
  const named = new Set([
    ...(parsed.adar?.airportIds ?? []),
    ...(parsed.adr ? airportsOfRecords(parsed.adr) : []),
  ])
  const namedClasses = [...(parsed.adar?.records ?? []), ...(parsed.adr?.records ?? [])].flatMap(
    (record) => record.aircraftClasses,
  )
  const classes = parsed.accriteria && (await classesToKeep(req, parsed.accriteria, namedClasses))
  const classesInUpload = parsed.accriteria &&
    classes && {
      kept: new Set(classes.classes.map(({ code }) => code)),
      defined: new Set(parsed.accriteria.defined.keys()),
    }
  if (parsed.adar) await refuseAdarFaults(req, parsed.adar, classesInUpload)
  if (parsed.adr) await refuseAdrFaults(req, parsed.adr, classesInUpload)
  if (parsed.fix?.faults.length) {
    throw new ValidationError({
      errors: parsed.fix.faults.map((message) => ({ path: 'Fix.xml', message })),
    })
  }
  // The fixes there will be after the upload, settled before anything is written: they decide which
  // airways are kept, though Fix.xml is written after Airway.xml.
  const asksForFixes = parsed.adr || parsed.dp || parsed.airway
  const fixes = parsed.fix?.fixes ?? (asksForFixes ? await storedFixes(req) : [])
  const airways = parsed.airway && airwaysToKeep(parsed.airway, new Set(fixes.map(fixKey)))
  const disagreements = await rnavNotes(req, parsed.adr, parsed.dp)
  // Only where Fix.xml isn't sent: sent, it brings every fix it has that is named.
  const notStored = (names: string[]) => (parsed.fix ? [] : notStoredNotes(names, fixes))
  const result: AdaptationReport = { dryRun, files: {} }
  if (parsed.airport) {
    result.files.airport = {
      release: parsed.airport.release,
      records: await writeAirports(req, parsed.airport, dryRun, named),
    }
    if (!dryRun) await recordRelease(req, 'airport', parsed.airport.release)
  }
  if (parsed.accriteria && classes) {
    result.files.accriteria = {
      release: parsed.accriteria.release,
      records: await writeAircraftClasses(req, classes, dryRun),
    }
    if (!dryRun) await recordRelease(req, 'accriteria', parsed.accriteria.release)
  }
  if (parsed.ierrcriteria) {
    result.files.ierrcriteria = {
      release: parsed.ierrcriteria.release,
      records: await writeNavCriteria(req, parsed.ierrcriteria, dryRun),
    }
    if (!dryRun) await recordRelease(req, 'ierrcriteria', parsed.ierrcriteria.release)
  }
  // The airports this upload adds, which in a check are not there to be found.
  const airportsAdded = new Set(
    parsed.airport?.airports
      .filter(({ artcc, id }) => artcc === 'ZID' || named.has(id))
      .map(({ id }) => id),
  )
  if (parsed.adar) {
    const { records, airportsCreated } = await writeRoutes(req, parsed.adar, dryRun, airportsAdded)
    for (const code of airportsCreated) airportsAdded.add(code)
    result.files.adar = { release: parsed.adar.release, records, airportsCreated }
    if (!dryRun) await recordRelease(req, 'adar', parsed.adar.release)
  }
  if (parsed.adr) {
    const { release } = parsed.adr
    const notes = [
      ...parsed.adr.notes,
      ...disagreements,
      ...notStored(fixesOfAdrs(parsed.adr.records)),
    ]
    const { records, airportsCreated } = await writeAdrs(req, parsed.adr, dryRun, airportsAdded)
    result.files.adr = { release, records, airportsCreated, ...(notes.length > 0 && { notes }) }
    if (!dryRun) await recordRelease(req, 'adr', release)
  }
  if (parsed.dp) {
    const { release } = parsed.dp
    const notes = [...disagreements, ...notStored(fixesOfProcedures(parsed.dp.procedures))]
    const records = await writeProcedures(req, parsed.dp, dryRun)
    result.files.dp = { release, records, ...(notes.length > 0 && { notes }) }
    if (!dryRun) await recordRelease(req, 'dp', release)
  }
  if (parsed.airway && airways) {
    const { release } = parsed.airway
    result.files.airway = { release, records: await writeAirways(req, airways, dryRun) }
    if (!dryRun) await recordRelease(req, 'airway', release)
  }
  if (parsed.fix) {
    const { release } = parsed.fix
    result.files.fix = { release, records: await writeFixes(req, parsed.fix, dryRun) }
    if (!dryRun) await recordRelease(req, 'fix', release)
  }
  if (parsed.cdrs) {
    // The file names no release, so the Global records only when and by whom.
    const release = { version: null, date: null }
    result.files.cdrs = { release, records: await writeCdrs(req, parsed.cdrs, dryRun) }
    if (!dryRun) await recordRelease(req, 'cdrs', release)
  }
  return result
}

/** A refusal as the screen reads it, `{ errors: [{ message }] }`, or null if it isn't one. */
function refusalOf(error: unknown): Response | null {
  if (error instanceof ValidationError) {
    const errors = error.data.errors.map(({ message }) => ({ message }))
    return Response.json({ errors }, { status: 400 })
  }
  if (error instanceof APIError) {
    return Response.json({ errors: [{ message: error.message }] }, { status: error.status })
  }
  return null
}

async function answer(work: () => Promise<AdaptationReport | DetailsReport>) {
  try {
    return Response.json(await work())
  } catch (error) {
    const refusal = refusalOf(error)
    if (refusal) return refusal
    throw error
  }
}

export const adaptationEndpoints: Endpoint[] = [
  {
    path: ADAPTATION_ENDPOINTS.check,
    method: 'post',
    handler: (req) => answer(() => adaptationUpload(req, { dryRun: true })),
  },
  {
    // One transaction: a failure part-way writes nothing. Two uploads at once are not refused:
    // there is no stale check, and the last to commit wins. The OurAirports lookup follows the
    // commit, outside it: whatever it meets, the upload stands (routing 0004).
    path: ADAPTATION_ENDPOINTS.upload,
    method: 'post',
    handler: (req) =>
      answer(async () => {
        const report = await inTransaction(req, () => adaptationUpload(req, { dryRun: false }))
        if (report.files.airport) report.details = await fillAirportDetailsAfterUpload(req)
        return report
      }),
  },
  {
    path: ADAPTATION_ENDPOINTS.fillDetails,
    method: 'post',
    handler: (req) =>
      answer(async () => {
        requireEditor(req)
        return fillAirportDetails(req)
      }),
  },
]
