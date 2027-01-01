import { APIError, ValidationError, type Endpoint, type PayloadRequest } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { inTransaction } from '@/courseware/edition-actions'
import type { Adr, NavCriterion, User } from '@/payload-types'
import { keepsCenter, keepsSharedData, ROUTING_EDITOR, SHARED_DATA_CENTER } from '@/routing/access'
import { airportCode, airportsByIdentifier } from '@/routing/airport'
import { notYourFileMessage } from '@/routing/artcc'
import { sameValue } from '@/routing/edited-since-upload'
import { classGap, leftOutOf } from '@/routing/v1'
import { readAcCriteria, type AcCriteriaFile } from './accriteria'
import { readAdar, type AdarFile } from './adar'
import { context, refuseAdarFaults, writeRoutes } from './adar-upload'
import { readAdr, type AdrFile } from './adr'
import { refuseAdrFaults, writeAdrs } from './adr-upload'
import { readAirports, type AirportFile } from './airport'
import { readCdrs, type CdrFile } from './cdrs'
import { writeCdrs } from './cdrs-upload'
import { readIerrCriteria, type IerrCriteriaFile } from './ierrcriteria'
import { writeFacilities } from './facilities-upload'
import {
  ADAPTATION_ENDPOINTS,
  ADAPTATION_FILES,
  fieldOf,
  FILL_DETAILS_MESSAGE,
  NASR_PARTS,
  NO_FILE_MESSAGE,
  NOT_ALLOWED_MESSAGE,
  REQUEST_LIMIT_BYTES,
  REQUEST_TOO_LARGE_MESSAGE,
  sharedFilesMessage,
  sizeRefusal,
  type AdaptationReport,
  type DetailsReport,
  type RecordReport,
} from './form'
import { readNasrInSteps, type NasrFile } from './nasr'
import {
  heldClass,
  heldClasses,
  heldCriteria,
  heldCriterion,
  notYetStored,
  owned,
  undefinedCriteriaNote,
  type HeldByCms,
  type HeldRecords,
  type NamingRecord,
} from './named-records'
import { recordProgress, type Progress } from './progress'
import {
  fixesOfAdrs,
  notStoredNotes,
  rnavNotes,
  storedFixes,
  writeNavigation,
} from './navigation-upload'
import { NotThatFile } from './not-that-file'
import { fillAirportDetails, fillAirportDetailsAfterUpload } from './ourairports'
import { recordCenterRelease, recordRelease } from './releases'
import { textChunks } from './xml'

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
  nasr?: NasrFile
  cdrs?: CdrFile
}

/**
 * Each chosen file, read; or a refusal naming every file that is not what it was sent as. Shared
 * files from someone who doesn't keep them are refused before any file is read, and another center's
 * ADAR.xml or ADR.xml once its header says whose it is. That refusal is the only guard on their
 * records, which are written past access. Hands the attempt to whose it is as soon as that is known.
 */
async function readFiles(req: PayloadRequest, form: FormData, progress: Progress): Promise<Parsed> {
  const chosen = ADAPTATION_FILES.flatMap(({ key, name, shared }) => {
    const entry = form.get(name)
    return entry instanceof Blob && entry.size > 0 ? [{ key, name, shared, blob: entry }] : []
  })
  if (chosen.length === 0) throw new APIError(NO_FILE_MESSAGE, 400)
  const shared = chosen.filter((file) => file.shared).map(({ name }) => name)
  if (shared.length > 0 && !keepsSharedData(req.user as User)) {
    throw new APIError(sharedFilesMessage(shared), 403)
  }
  if (shared.length === chosen.length) await progress.belongsTo({ kind: 'shared' })
  const tooLarge = sizeRefusal(chosen.map(({ blob }) => blob.size))
  if (tooLarge) throw new APIError(tooLarge, 413)

  const parsed: Parsed = {}
  const faults: { path: string; message: string }[] = []
  for (const { key, name, blob } of chosen) {
    try {
      await progress.step(`reading ${name} (${blob.size} bytes)`)
      if (key === 'airport') parsed.airport = await readAirports(textChunks(blob))
      if (key === 'accriteria') parsed.accriteria = await readAcCriteria(textChunks(blob))
      if (key === 'ierrcriteria') parsed.ierrcriteria = await readIerrCriteria(textChunks(blob))
      if (key === 'adar') parsed.adar = await readAdar(textChunks(blob))
      if (key === 'adr') parsed.adr = await readAdr(textChunks(blob))
      if (key === 'nasr') {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        await progress.step('unpacking the bundle')
        parsed.nasr = await readNasrInSteps(bytes, (stage) => progress.step(`bundle: ${stage}`))
      }
      if (key === 'cdrs') parsed.cdrs = readCdrs(await blob.text(), SHARED_DATA_CENTER)
    } catch (error) {
      if (!(error instanceof NotThatFile)) throw error
      faults.push({ path: name, message: error.message })
    }
  }
  if (faults.length) throw new ValidationError({ errors: faults })
  const centers = new Set([parsed.adar, parsed.adr].flatMap((file) => (file ? [file.artcc] : [])))
  for (const artcc of centers) {
    if (!keepsCenter(req.user as User, artcc)) throw new APIError(notYourFileMessage(artcc), 403)
  }
  // Files of two centers stay their sender's: either center's editors would see the other's.
  const [artcc, ...others] = centers
  if (artcc && others.length === 0) await progress.belongsTo({ kind: 'center', artcc })
  return parsed
}

const sorted = (list: readonly string[] | null | undefined) => [...(list ?? [])].sort()
const sameList = (a: readonly string[] | null | undefined, b: readonly string[]) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

/**
 * The file's classes, every facility's: matched on facility and code, a new one created with an
 * empty label, an existing one's filters replaced and its label kept (routing 0002, 0004). No class
 * is deleted, whether hand-added or missing from the file. A class whose filters are unchanged but
 * which is marked as edited is written too, to clear the marker.
 *
 * A stored class with no facility is from before classes had one. It is matched on its code alone
 * and takes the facility of the file's; one the file doesn't have was made by hand here, and becomes
 * the CMS's own center's.
 */
async function writeAircraftClasses(
  req: PayloadRequest,
  file: AcCriteriaFile,
  dryRun: boolean,
): Promise<{ records: RecordReport; held: HeldRecords }> {
  const as = { req, user: req.user, overrideAccess: false, depth: 0, context } as const
  const held = await heldClasses(req)
  const { docs: stored } = await req.payload.find({
    collection: 'aircraft-classes',
    pagination: false,
    sort: 'code',
    ...as,
  })
  const byKey = new Map(
    stored.flatMap((doc) => (doc.facility ? [[owned(doc.facility, doc.code), doc] as const] : [])),
  )
  const unowned = new Map(stored.flatMap((doc) => (doc.facility ? [] : [[doc.code, doc] as const])))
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

  for (const record of file.classes) {
    const name = owned(record.facility, record.code)
    const data = { ...record, defined: true, editedSinceUpload: false }
    let existing = byKey.get(name)
    if (!existing) {
      existing = unowned.get(record.code)
      unowned.delete(record.code)
      held.unowned.delete(record.code)
    }
    if (!existing) {
      added.push(name)
      let id = notYetStored(name)
      if (!dryRun) {
        const made = await req.payload.create({
          collection: 'aircraft-classes',
          data: { ...data, label: '' },
          ...as,
        })
        id = made.id
      }
      held.byName.set(name, heldClass(id, data))
      continue
    }
    held.byName.set(name, heldClass(existing.id, data))
    const sameFilters =
      sameList(existing.types, record.types) &&
      sameList(existing.carriers, record.carriers) &&
      sameList(existing.engineTypes, record.engineTypes) &&
      sameValue(existing.performance, record.performance)
    const same = sameFilters && existing.facility === record.facility && existing.defined === true
    if (same) unchanged.push(name)
    else changed.push(name)
    if (!sameFilters && existing.editedSinceUpload) report.editedByHand.push(name)
    if (!dryRun && (!same || existing.editedSinceUpload)) {
      await req.payload.update({ collection: 'aircraft-classes', id: existing.id, data, ...as })
    }
  }

  const taken = new Set([
    ...byKey.keys(),
    ...file.classes.map(({ facility, code }) => owned(facility, code)),
  ])
  for (const [code, doc] of unowned) {
    const name = owned(SHARED_DATA_CENTER, code)
    // The center has one of that code already: the class stays as it is, for an editor to settle.
    if (taken.has(name)) continue
    held.byName.set(name, heldClass(doc.id, { ...doc, facility: SHARED_DATA_CENTER }))
    held.unowned.delete(code)
    changed.push(name)
    if (!dryRun) {
      await req.payload.update({
        collection: 'aircraft-classes',
        id: doc.id,
        data: { facility: SHARED_DATA_CENTER },
        ...as,
      })
    }
  }
  return { records: report, held }
}

/** Coordinates are stored to six places; two values within a hair of each other are the same. */
const sameDegrees = (stored: number | null | undefined, given: number) =>
  stored != null && Math.abs(stored - given) < 1e-7

/**
 * The airports (routing decisions 0003, 0004). Every record of the file is kept, whatever its
 * owning center: a filed route can end at any of them. Matched on the identifier against `icao`
 * or `faa`. A new airport is created; an existing one has its identifier (the one the file gives),
 * coordinates and owning center replaced and everything else kept. No airport is deleted. The
 * stored airports are all read at once.
 */
async function writeAirports(
  req: PayloadRequest,
  file: AirportFile,
  dryRun: boolean,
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
  const byIdentifier = airportsByIdentifier(stored)

  const changed: string[] = []
  const report: RecordReport = { added: 0, changed, unchanged: 0, editedByHand: [], skipped: 0 }
  let added = 0
  let unchanged = 0
  for (const record of file.airports) {
    const existing = byIdentifier.get(record.id)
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

/** A record that names criteria, each as `owned` writes it. */
type NamingCriteria = {
  record: string
  criteria: string[]
  /**
   * Whether this file's report warns of the record: it is of a center the uploader keeps, and this
   * upload doesn't replace it with its own file's, whose report warns.
   */
  warned: boolean
}

/**
 * Every record that names a criteria: every center's stored routes and ADRs, and those of the
 * ADAR.xml and ADR.xml sent with the file.
 */
async function namingCriteria(
  req: PayloadRequest,
  stored: readonly NavCriterion[],
  { adar, adr }: Parsed,
): Promise<NamingCriteria[]> {
  const as = { pagination: false, depth: 0, req, overrideAccess: true } as const
  const { docs: routes } = await req.payload.find({
    collection: 'adars',
    select: { artcc: true, adarId: true, routeString: true, source: true, navRequirements: true },
    sort: 'routeString',
    ...as,
  })
  const { docs: adrs } = await req.payload.find({
    collection: 'adrs',
    select: { artcc: true, adrId: true, navRequirements: true },
    sort: 'adrId',
    ...as,
  })
  const names = new Map(stored.map(({ id, facility, eramId }) => [id, owned(facility, eramId)]))
  const namesStored = ({ navRequirements }: Pick<Adr, 'navRequirements'>) =>
    (navRequirements ?? []).map(({ criteria }) => names.get(criteria as string) ?? '')
  const theirs = ({ artcc }: Pick<Adr, 'artcc'>) => keepsCenter(req.user as User, artcc)
  const namesSent = ({ navRequirements }: NamingRecord) =>
    navRequirements.map(({ criteria }) => owned(criteria.facility, criteria.id))
  return [
    ...routes.map((route) => ({
      // A route with no ADAR id is not silent: it has a route string.
      record: route.adarId || route.routeString || '',
      criteria: namesStored(route),
      warned: theirs(route) && !(route.source === 'adar' && route.artcc === adar?.artcc),
    })),
    ...adrs.map((each) => ({
      record: each.adrId,
      criteria: namesStored(each),
      warned: theirs(each) && each.artcc !== adr?.artcc,
    })),
    ...(adar?.records ?? []).map((record) => ({
      record: record.adarId,
      criteria: namesSent(record),
      warned: false,
    })),
    ...(adr?.records ?? []).map((record) => ({
      record: record.adrId,
      criteria: namesSent(record),
      warned: false,
    })),
  ]
}

/**
 * The navigation criteria (ict 0017), every facility's: matched on facility and `eramId`, a new one
 * created and a stored one's every field replaced. One the file no longer has is deleted, unless any
 * center's route or ADR names it: that one stays as it was, marked as not defined, with a note for
 * each record naming it that is of a center the uploader keeps. The collection refuses every write
 * through access, so these are made below it.
 */
async function writeNavCriteria(
  req: PayloadRequest,
  file: IerrCriteriaFile,
  /** The other files of the upload. */
  parsed: Parsed,
  dryRun: boolean,
): Promise<{ records: RecordReport; notes: string[]; held: HeldRecords }> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs: stored } = await req.payload.find({
    collection: 'nav-criteria',
    pagination: false,
    sort: ['facility', 'eramId'],
    ...as,
  })
  const byKey = new Map(stored.map((doc) => [owned(doc.facility, doc.eramId), doc]))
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
  const held: HeldRecords = { byName: new Map(), unowned: new Map() }

  for (const record of file.criteria) {
    const name = owned(record.facility, record.eramId)
    const data = { ...record, defined: true }
    const existing = byKey.get(name)
    byKey.delete(name)
    if (!existing) {
      added.push(name)
      const id = dryRun
        ? notYetStored(name)
        : (await req.payload.create({ collection: 'nav-criteria', data, ...as })).id
      held.byName.set(name, heldCriterion(id, data))
      continue
    }
    held.byName.set(name, heldCriterion(existing.id, data))
    const same =
      existing.defined === true &&
      existing.group === record.group &&
      existing.groupFacility === record.groupFacility &&
      sameList(existing.equipmentAnyOf, record.equipmentAnyOf) &&
      sameList(existing.equipmentAllOf, record.equipmentAllOf) &&
      sameList(existing.surveillanceAnyOf, record.surveillanceAnyOf) &&
      (existing.surveillanceList ?? null) === record.surveillanceList &&
      sameList(existing.advancedNavCapabilityList, record.advancedNavCapabilityList) &&
      existing.qualificationJoin === record.qualificationJoin &&
      sameQualifications(existing.qualifications, record.qualifications)
    if (same) {
      unchanged.push(name)
      continue
    }
    changed.push(name)
    if (!dryRun) {
      await req.payload.update({ collection: 'nav-criteria', id: existing.id, data, ...as })
    }
  }

  // What is left was not in the file.
  const naming = await namingCriteria(req, stored, parsed)
  const named = new Set(naming.flatMap(({ criteria }) => criteria))
  for (const [name, { id, facility, eramId, defined }] of byKey) {
    if (!named.has(name)) {
      removed.push(name)
      if (!dryRun) await req.payload.delete({ collection: 'nav-criteria', id, ...as })
      continue
    }
    held.byName.set(name, heldCriterion(id, { facility, eramId, defined: false }))
    if (defined) {
      changed.push(name)
      if (!dryRun) {
        await req.payload.update({
          collection: 'nav-criteria',
          id,
          data: { defined: false },
          ...as,
        })
      }
    } else unchanged.push(name)
  }
  const notes = naming
    .filter(({ warned }) => warned)
    .flatMap(({ record, criteria }) =>
      criteria
        .filter((name) => held.byName.get(name)?.defined === false)
        .map((name) => undefinedCriteriaNote(record, name)),
    )
  // Two manual routes may have one route string, and so one line.
  return { records: report, notes: [...new Set(notes)], held }
}

function requireEditor(req: PayloadRequest) {
  if (!mayActAs(req.user as RoleHolder, ROUTING_EDITOR)) {
    throw new APIError(NOT_ALLOWED_MESSAGE, 403)
  }
}

/**
 * Checks or runs an upload of the form, as the signed-in person. Only a routing editor (or the CMS
 * admin) may; anyone else is refused before the form is read. The files every center shares are
 * taken only from Indy Center's, and a center's own only from its editors. Files are processed in
 * the order of `ADAPTATION_FILES` (routing 0004).
 */
export async function adaptationUpload(
  req: PayloadRequest,
  { dryRun }: { dryRun: boolean },
): Promise<AdaptationReport> {
  requireEditor(req)
  const progress = recordProgress(req.payload, req.user as User, dryRun ? 'check' : 'upload')
  try {
    const report = await checkOrUpload(req, dryRun, progress)
    await progress.end('answered')
    return report
  } catch (error) {
    if (error instanceof ValidationError || error instanceof APIError) await progress.end('refused')
    else await progress.end('failed', error instanceof Error ? error.stack : String(error))
    throw error
  }
}

async function checkOrUpload(
  req: PayloadRequest,
  dryRun: boolean,
  progress: Progress,
): Promise<AdaptationReport> {
  // The limit is ours: Payload sets none for a custom endpoint. A request that names its size is
  // refused before it is read; every request is then held to the sizes of its files.
  if (Number(req.headers.get('content-length')) > REQUEST_LIMIT_BYTES) {
    throw new APIError(REQUEST_TOO_LARGE_MESSAGE, 413)
  }
  await progress.step('receiving the files')
  const form = await req.formData?.().catch(() => null)
  if (!form) throw new APIError(NO_FILE_MESSAGE, 400)

  const parsed = await readFiles(req, form, progress)
  await progress.step('comparing with what is stored')
  if (parsed.ierrcriteria?.faults.length) {
    throw new ValidationError({
      errors: parsed.ierrcriteria.faults.map((message) => ({ path: 'IERRCriteria.xml', message })),
    })
  }
  // The ADAR and ADR files' faults are all found before anything is written.
  if (parsed.adar) refuseAdarFaults(parsed.adar)
  if (parsed.adr) refuseAdrFaults(parsed.adr)
  if (parsed.nasr?.faults.length) {
    const path = fieldOf('nasr')
    throw new ValidationError({
      errors: parsed.nasr.faults.map((message) => ({ path, message })),
    })
  }
  const disagreements = await rnavNotes(req, parsed.adr, parsed.nasr?.procedures.kept)
  const result: AdaptationReport = { dryRun, files: {} }
  if (parsed.airport) {
    result.files.airport = {
      release: parsed.airport.release,
      records: await writeAirports(req, parsed.airport, dryRun),
    }
    if (!dryRun) await recordRelease(req, 'airport', parsed.airport.release)
  }
  // What the CMS holds after the two national files, which a check hasn't written.
  const held: Partial<HeldByCms> = {}
  if (parsed.accriteria) {
    const { release, classes } = parsed.accriteria
    const written = await writeAircraftClasses(req, parsed.accriteria, dryRun)
    held.classes = written.held
    const gaps = classes.map((each) => classGap({ ...each, defined: true }))
    result.files.accriteria = { release, records: written.records, ...leftOutOf(gaps) }
    if (!dryRun) await recordRelease(req, 'accriteria', parsed.accriteria.release)
  }
  if (parsed.ierrcriteria) {
    const { release } = parsed.ierrcriteria
    const {
      records,
      notes,
      held: criteria,
    } = await writeNavCriteria(req, parsed.ierrcriteria, parsed, dryRun)
    held.criteria = criteria
    result.files.ierrcriteria = { release, records, ...(notes.length > 0 && { notes }) }
    if (!dryRun) await recordRelease(req, 'ierrcriteria', release)
  }
  // The airports this upload adds, which in a check are not there to be found.
  const airportsAdded = new Set(parsed.airport?.airports.map(({ id }) => id))
  // ADAR.xml and ADR.xml add to one record of what is held, so what both name is made once.
  const heldNow = async (): Promise<HeldByCms> => ({
    classes: (held.classes ??= await heldClasses(req)),
    criteria: (held.criteria ??= await heldCriteria(req)),
  })
  if (parsed.adar) {
    const { release, artcc } = parsed.adar
    const { notes, ...written } = await writeRoutes(
      req,
      parsed.adar,
      dryRun,
      airportsAdded,
      await heldNow(),
    )
    for (const code of written.airportsCreated) airportsAdded.add(code)
    result.files.adar = { release, ...written, ...(notes.length > 0 && { notes }) }
    if (!dryRun) await recordCenterRelease(req, artcc, 'adar', release)
  }
  if (parsed.adr) {
    const { release, artcc } = parsed.adr
    // Against the fixes there will be after the upload: the bundle's where it is sent.
    const fixes = parsed.nasr?.fixes.kept ?? (await storedFixes(req))
    const { notes: undefinedNames, ...written } = await writeAdrs(
      req,
      parsed.adr,
      dryRun,
      airportsAdded,
      await heldNow(),
    )
    const notes = [
      ...parsed.adr.notes,
      ...undefinedNames,
      ...disagreements.adr,
      ...notStoredNotes(fixesOfAdrs(parsed.adr.records), fixes),
    ]
    for (const code of written.airportsCreated) airportsAdded.add(code)
    result.files.adr = { release, ...written, ...(notes.length > 0 && { notes }) }
    if (!dryRun) await recordCenterRelease(req, artcc, 'adr', release)
  }
  if (parsed.nasr) {
    const { release } = parsed.nasr
    await progress.step('navigation data against what is stored')
    const records = await writeNavigation(req, parsed.nasr, dryRun)
    await progress.step('airports against what is stored')
    const airports = await writeFacilities(req, parsed.nasr.facilities, dryRun, {
      file: parsed.airport,
      created: airportsAdded,
    })
    await progress.step('CDRs against what is stored')
    result.files.nasr = {
      release,
      fixes: { records: records.fixes },
      airways: { records: records.airways },
      departureProcedures: {
        records: records.departureProcedures,
        ...(disagreements.procedures.length > 0 && { notes: disagreements.procedures }),
      },
      arrivalProcedures: { records: records.arrivalProcedures },
      // The CDR file sent with the bundle is the one written, below.
      ...(!parsed.cdrs && {
        cdrs: { records: await writeCdrs(req, parsed.nasr.cdrs, dryRun) },
      }),
      airports,
    }
    if (!dryRun) {
      for (const { key } of NASR_PARTS) {
        if (result.files.nasr[key]) await recordRelease(req, key, release)
      }
    }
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
        // It writes what an airport holds, which every center shares.
        if (!keepsSharedData(req.user as User)) throw new APIError(FILL_DETAILS_MESSAGE, 403)
        return fillAirportDetails(req)
      }),
  },
]
