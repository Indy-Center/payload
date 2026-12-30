import { ValidationError, type PayloadRequest } from 'payload'
import type { Adar } from '@/payload-types'
import { airportsByIdentifier } from '@/routing/airport'
import { ADAPTATION_UPLOAD, sameValue } from '@/routing/edited-since-upload'
import {
  NO_ROUTES_MESSAGE,
  missingClassMessage,
  undefinedClassMessage,
  unsupportedClassMessage,
  type AdarFault,
  type AdarFile,
  type AdarRecord,
} from './adar'
import type { RecordReport } from './form'

/**
 * The routes `ADAR.xml` supplies (routing decisions 0001, 0002, 0004, 0005). Matched on `adarId`: a
 * route in the file is created or has every field the file gives replaced, its admin comment and
 * public id kept; an `adar` route missing from the file is deleted. Manual routes are never touched,
 * and no airport or class is deleted. Every write carries the upload's context flag and sets
 * `editedSinceUpload` false.
 */

/** The context every write of an upload carries, so the "edited since upload" hook lets it be. */
export const context = { [ADAPTATION_UPLOAD]: true }

export type Identifiers = Map<string, string>

/** An airport identifier as a new airport's one identifier: ICAO when it looks like one. */
const ICAO_SHAPE = /^[KCP][A-Z]{3}$/
export const identifierField = (id: string) => (ICAO_SHAPE.test(id) ? { icao: id } : { faa: id })

/** The ids a relationship holds, sorted, so two can be compared whatever their order. */
export const ids = (list: readonly unknown[] | null | undefined): string[] =>
  (list ?? [])
    .map((each) =>
      String(typeof each === 'object' && each !== null ? (each as { id: unknown }).id : each),
    )
    .sort()

/** The classes of the `ACCriteria.xml` sent with an ADAR or ADR file: those it defines, those kept. */
export type ClassesInUpload = { kept: ReadonlySet<string>; defined: ReadonlySet<string> }

/**
 * A fault for each class a record names that the CMS lacks. A class is there if the CMS has it or
 * the upload's `ACCriteria.xml` brings it (routing 0009). `missing` words the fault for a file sent
 * without one.
 */
export async function lackingClassFaults(
  req: PayloadRequest,
  records: readonly { index: number; id: string; aircraftClasses: readonly string[] }[],
  classesInUpload: ClassesInUpload | undefined,
  missing: (id: string, code: string) => string,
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
  // A class the records name is asked for, so one the file defines and doesn't keep is one the
  // CMS can't hold.
  const lacking = !classesInUpload
    ? missing
    : (id: string, code: string) =>
        classesInUpload.defined.has(code)
          ? unsupportedClassMessage(id, code)
          : undefinedClassMessage(id, code)
  return records.flatMap(({ index, id, aircraftClasses }) =>
    aircraftClasses
      .filter((code) => !have.has(code))
      .map((code) => ({ index, message: lacking(id, code) })),
  )
}

/**
 * The ids of the airports of these codes, creating those the CMS lacks with one identifier and
 * nothing else. In a check nothing is written, so an airport not there yet has a placeholder.
 */
export async function airportsNamed(
  req: PayloadRequest,
  codes: Iterable<string>,
  dryRun: boolean,
  /** Codes an earlier step of this upload adds, which a check hasn't written. */
  alreadyAdded: ReadonlySet<string>,
): Promise<{ airports: Identifiers; created: string[] }> {
  const as = { req, user: req.user, overrideAccess: false, depth: 0, context } as const
  const stored = await req.payload.find({
    collection: 'airports',
    pagination: false,
    select: { icao: true, faa: true },
    ...as,
  })
  const airports: Identifiers = new Map(
    [...airportsByIdentifier(stored.docs)].map(([code, doc]) => [code, doc.id]),
  )

  const created: string[] = []
  for (const code of codes) {
    if (airports.has(code)) continue
    if (alreadyAdded.has(code)) {
      airports.set(code, `new:${code}`)
      continue
    }
    created.push(code)
    if (dryRun) airports.set(code, `new:${code}`)
    else {
      const airport = await req.payload.create({
        collection: 'airports',
        data: { ...identifierField(code), editedSinceUpload: false },
        ...as,
      })
      airports.set(code, airport.id)
    }
  }
  return { airports, created }
}

/** The ids of the classes the records name; a placeholder for one a check hasn't written. */
export async function classesNamed(
  req: PayloadRequest,
  records: readonly { aircraftClasses: readonly string[] }[],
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

/** Throws a refusal listing every fault the file shows, with the classes the CMS lacks. */
export async function refuseAdarFaults(
  req: PayloadRequest,
  file: AdarFile,
  classesInUpload: ClassesInUpload | undefined,
) {
  // A file with no records would remove every `adar` route, which no one sends it to do. Where it
  // has records that were only faulty, their faults say more than this does.
  if (file.records.length === 0 && file.faults.length === 0) {
    throw new ValidationError({ errors: [{ path: 'ADAR.xml', message: NO_ROUTES_MESSAGE }] })
  }
  const named = file.records.map(({ index, adarId, aircraftClasses }) => ({
    index,
    id: adarId,
    aircraftClasses,
  }))
  const faults = [
    ...file.faults,
    ...(await lackingClassFaults(req, named, classesInUpload, missingClassMessage)),
  ]
  if (faults.length === 0) return
  faults.sort((a, b) => a.index - b.index)
  throw new ValidationError({
    errors: faults.map(({ message }) => ({ path: 'ADAR.xml', message })),
  })
}

/** The values of the route a record describes, as written to the collection. */
function valuesOf(record: AdarRecord, airports: Identifiers, classes: Identifiers) {
  return {
    routeString: record.routeString,
    lowerAltitude: record.lowerAltitude,
    upperAltitude: record.upperAltitude,
    order: record.order,
    autoRouteLimit: record.autoRouteLimit,
    faaComment: record.faaComment,
    departures: record.departures.map((code) => airports.get(code)!),
    arrivals: record.arrivals.map((code) => airports.get(code)!),
    aircraftClasses: record.aircraftClasses.map((code) => classes.get(code)!),
    navRequirements: record.navRequirements.map(({ criteria, priority }) => ({
      criteria,
      priority,
    })),
  }
}

/** Whether a stored route already holds these values (the order of its relationships is not one). */
function sameRoute(stored: Adar, wanted: ReturnType<typeof valuesOf>) {
  const sortedNav = (
    rows: readonly { criteria?: string | null; priority?: number | null }[] | null | undefined,
  ) =>
    (rows ?? [])
      .map(({ criteria, priority }) => ({ criteria, priority }))
      .sort((a, b) => String(a.criteria).localeCompare(String(b.criteria)))
  return (
    sameValue(stored.routeString, wanted.routeString) &&
    sameValue(stored.lowerAltitude, wanted.lowerAltitude) &&
    sameValue(stored.upperAltitude, wanted.upperAltitude) &&
    sameValue(stored.order, wanted.order) &&
    sameValue(stored.autoRouteLimit, wanted.autoRouteLimit) &&
    sameValue(stored.faaComment, wanted.faaComment) &&
    sameValue(ids(stored.departures), ids(wanted.departures)) &&
    sameValue(ids(stored.arrivals), ids(wanted.arrivals)) &&
    sameValue(ids(stored.aircraftClasses), ids(wanted.aircraftClasses)) &&
    sameValue(sortedNav(stored.navRequirements), sortedNav(wanted.navRequirements))
  )
}

export async function writeRoutes(
  req: PayloadRequest,
  file: AdarFile,
  dryRun: boolean,
  /** Airport identifiers the Airport.xml sent with this file adds, which a check hasn't written. */
  airportsFromFile: ReadonlySet<string>,
): Promise<{ records: RecordReport; airportsCreated: string[] }> {
  const as = { req, user: req.user, overrideAccess: false, depth: 0, context } as const

  const { airports, created } = await airportsNamed(req, file.airportIds, dryRun, airportsFromFile)
  const classes = await classesNamed(req, file.records)

  const routes = await req.payload.find({
    collection: 'adars',
    where: { source: { equals: 'adar' } },
    pagination: false,
    ...as,
  })
  const byAdarId = new Map(
    routes.docs.flatMap((doc) => (doc.adarId ? [[doc.adarId, doc] as const] : [])),
  )

  const added: string[] = []
  const changed: string[] = []
  const unchanged: string[] = []
  const removed: string[] = []
  const records: RecordReport = {
    added,
    changed,
    unchanged,
    editedByHand: [],
    removed,
    skipped: 0,
  }
  const byHand = (id: string, routeString: string | null | undefined) =>
    records.editedByHand.push(`${id}: ${routeString ?? ''}`)

  for (const record of file.records) {
    const existing = byAdarId.get(record.adarId)
    byAdarId.delete(record.adarId)
    const wanted = valuesOf(record, airports, classes)
    if (!existing) {
      added.push(record.adarId)
      if (!dryRun) {
        await req.payload.create({
          collection: 'adars',
          data: { ...wanted, source: 'adar', adarId: record.adarId, editedSinceUpload: false },
          ...as,
        })
      }
      continue
    }
    const same = sameRoute(existing, wanted)
    if (same) unchanged.push(record.adarId)
    else {
      changed.push(record.adarId)
      if (existing.editedSinceUpload) byHand(record.adarId, existing.routeString)
    }
    if (!dryRun && (!same || existing.editedSinceUpload)) {
      await req.payload.update({
        collection: 'adars',
        id: existing.id,
        data: { ...wanted, editedSinceUpload: false },
        ...as,
      })
    }
  }

  // What is left was not in the file.
  for (const [adarId, route] of byAdarId) {
    removed.push(adarId)
    if (route.editedSinceUpload) byHand(adarId, route.routeString)
    if (!dryRun) await req.payload.delete({ collection: 'adars', id: route.id, ...as })
  }

  return { records, airportsCreated: created }
}
