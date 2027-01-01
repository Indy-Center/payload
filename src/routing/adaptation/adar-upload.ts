import { ValidationError, type PayloadRequest } from 'payload'
import type { Adar } from '@/payload-types'
import { airportsByIdentifier } from '@/routing/airport'
import { ADAPTATION_UPLOAD, sameValue } from '@/routing/edited-since-upload'
import { leftOutOf } from '@/routing/v1'
import { NO_ROUTES_MESSAGE, type AdarFile, type AdarRecord } from './adar'
import type { LeftOut, RecordReport } from './form'
import {
  gapOfRecord,
  holdAllNamed,
  namedValues,
  undefinedNotes,
  type HeldByCms,
} from './named-records'

/**
 * A center's routes, as its `ADAR.xml` supplies them (routing decisions 0001, 0002, 0004, 0005).
 * Matched on `adarId` among that center's: a route in the file is created or has every field the
 * file gives replaced, its admin comment and public id kept; an `adar` route missing from the file
 * is deleted. Manual routes and other centers' are never touched, and no airport or class is
 * deleted. An airport, class or criteria the CMS lacks is made. Every write carries the upload's
 * context flag and sets `editedSinceUpload` false.
 */

/** The context every write of an upload carries, so the "edited since upload" hook lets it be. */
export const context = { [ADAPTATION_UPLOAD]: true }

export type Identifiers = Map<string, string>

/** What writing a file of records did, or a check would do: its report but for the release. */
export type RecordsWritten = {
  records: RecordReport
  airportsCreated: string[]
  notes: string[]
  leftOut?: LeftOut[]
}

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

/**
 * The ids of the airports of these codes, creating those the CMS lacks with one identifier and
 * nothing else. In a check nothing is written, so an airport not there yet has a placeholder. Made
 * below access: the upload makes them whoever may create airports.
 */
export async function airportsNamed(
  req: PayloadRequest,
  codes: Iterable<string>,
  dryRun: boolean,
  /** Codes an earlier step of this upload adds, which a check hasn't written. */
  alreadyAdded: ReadonlySet<string>,
): Promise<{ airports: Identifiers; created: string[] }> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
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

/** Throws a refusal listing every fault the file shows, in its order. */
export function refuseAdarFaults({ records, faults }: AdarFile) {
  // A file with no records would remove every `adar` route of its center, which no one sends it to
  // do. Where it has records that were only faulty, their faults say more than this does.
  if (records.length === 0 && faults.length === 0) {
    throw new ValidationError({ errors: [{ path: 'ADAR.xml', message: NO_ROUTES_MESSAGE }] })
  }
  if (faults.length === 0) return
  throw new ValidationError({
    errors: faults.map(({ message }) => ({ path: 'ADAR.xml', message })),
  })
}

/** The values of the route a record describes, as written to the collection. */
function valuesOf(record: AdarRecord, airports: Identifiers, held: HeldByCms) {
  return {
    routeString: record.routeString,
    silentRouteString: record.silentRouteString,
    clearanceText: record.clearanceText,
    departureContentCriteria: record.departureContentCriteria,
    destinationContentCriteria: record.destinationContentCriteria,
    transmittedAltitudes: record.transmittedAltitudes,
    lowerAltitude: record.lowerAltitude,
    upperAltitude: record.upperAltitude,
    order: record.order,
    autoRouteLimit: record.autoRouteLimit,
    faaComment: record.faaComment,
    departures: record.departures.map((code) => airports.get(code)!),
    arrivals: record.arrivals.map((code) => airports.get(code)!),
    ...namedValues(record, held),
  }
}

/** Whether a stored route already holds these values (the order of its relationships is not one). */
function sameRoute(stored: Adar, wanted: ReturnType<typeof valuesOf>) {
  const sortedNav = (
    rows: readonly { criteria: unknown; priority?: number | null }[] | null | undefined,
  ) =>
    (rows ?? [])
      .map(({ criteria, priority }) => ({ criteria, priority }))
      .sort((a, b) => String(a.criteria).localeCompare(String(b.criteria)))
  return (
    sameValue(stored.routeString, wanted.routeString) &&
    sameValue(stored.silentRouteString, wanted.silentRouteString) &&
    sameValue(stored.clearanceText, wanted.clearanceText) &&
    sameValue(stored.departureContentCriteria, wanted.departureContentCriteria) &&
    sameValue(stored.destinationContentCriteria, wanted.destinationContentCriteria) &&
    sameValue(stored.transmittedAltitudes, wanted.transmittedAltitudes) &&
    sameValue(stored.lowerAltitude, wanted.lowerAltitude) &&
    sameValue(stored.upperAltitude, wanted.upperAltitude) &&
    sameValue(stored.order, wanted.order) &&
    sameValue(stored.autoRouteLimit, wanted.autoRouteLimit) &&
    sameValue(stored.faaComment, wanted.faaComment) &&
    sameValue(ids(stored.departures), ids(wanted.departures)) &&
    sameValue(ids(stored.arrivals), ids(wanted.arrivals)) &&
    sameValue(ids(stored.aircraftClasses), ids(wanted.aircraftClasses)) &&
    sameValue(ids(stored.excludedAircraftClasses), ids(wanted.excludedAircraftClasses)) &&
    sameValue(sortedNav(stored.navRequirements), sortedNav(wanted.navRequirements))
  )
}

export async function writeRoutes(
  req: PayloadRequest,
  file: AdarFile,
  dryRun: boolean,
  /** Airport identifiers the Airport.xml sent with this file adds, which a check hasn't written. */
  airportsFromFile: ReadonlySet<string>,
  held: HeldByCms,
): Promise<RecordsWritten> {
  // Past access: only an upload sets a route's source.
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const

  const { airports, created } = await airportsNamed(req, file.airportIds, dryRun, airportsFromFile)
  await holdAllNamed(req, file.records, held, dryRun)

  const routes = await req.payload.find({
    collection: 'adars',
    where: { source: { equals: 'adar' }, artcc: { equals: file.artcc } },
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
  const byHand = (id: string, { routeString, silentRouteString }: Adar) =>
    records.editedByHand.push(`${id}: ${routeString || silentRouteString || ''}`)

  for (const record of file.records) {
    const existing = byAdarId.get(record.adarId)
    byAdarId.delete(record.adarId)
    const wanted = valuesOf(record, airports, held)
    if (!existing) {
      added.push(record.adarId)
      if (!dryRun) {
        await req.payload.create({
          collection: 'adars',
          data: {
            ...wanted,
            source: 'adar',
            artcc: file.artcc,
            adarId: record.adarId,
            editedSinceUpload: false,
          },
          ...as,
        })
      }
      continue
    }
    const same = sameRoute(existing, wanted)
    if (same) unchanged.push(record.adarId)
    else {
      changed.push(record.adarId)
      if (existing.editedSinceUpload) byHand(record.adarId, existing)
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
    if (route.editedSinceUpload) byHand(adarId, route)
    if (!dryRun) await req.payload.delete({ collection: 'adars', id: route.id, ...as })
  }

  const notes = file.records.flatMap((record) => undefinedNotes(record.adarId, record, held))
  const gaps = file.records.map((record) => gapOfRecord(record, held, !record.routeString))
  return { records, airportsCreated: created, notes, ...leftOutOf(gaps) }
}
