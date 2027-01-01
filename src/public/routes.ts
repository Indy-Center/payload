import type { PayloadRequest, Where } from 'payload'
import type { CenterFileKey } from '@/routing/adaptation/form'
import { airportCode, type AirportIdentifiers } from '@/routing/airport'
import { ofV1Center, V1_CENTER } from '@/routing/v1'
import { v1Carries } from './v1-gaps'

/** `criteria` is the id, in lower case, of the criteria it names, such as rnav-departure. */
export type PublicNavRequirement = { criteria: string; priority: number | null }

/**
 * The routes, with the ADAR release they came from: what `GET /api/routing/v1/adars` serves, there
 * under `adars`. A contract with ICT: it is written here, not taken from `payload-types` (payload
 * decision 0006, routing decision 0008).
 */
export type PublicRoutes = {
  /** ZID's ADAR file, as its last upload recorded it. */
  release: {
    /** Null before any ADAR upload, or when the file did not state one. */
    version: string | null
    /** `YYYY-MM-DD` as the file states it; null before any ADAR upload, or when not stated. */
    date: string | null
  }
  routes: PublicRoute[]
}

/** One route. An event route that has ended is not served; one not yet started is. */
export type PublicRoute = {
  /** Stable: the ADAR id for an ADAR route, else an id of ours (never Payload's row id). */
  id: string
  source: 'adar' | 'rmt' | 'manual'
  routeString: string
  /** Airport codes: the ICAO identifier, else the FAA one. */
  departures: string[]
  arrivals: string[]
  /** Feet, inclusive. */
  lowerAltitude: number
  /** Feet, inclusive. */
  upperAltitude: number
  /** Aircraft class codes; empty means any aircraft. */
  aircraftClasses: string[]
  navRequirements: PublicNavRequirement[]
  /** Lower is preferred; null only on an event route. */
  order: number | null
  /** The window of an event route, ISO 8601 in UTC; null on every other route. */
  event: { name: string; start: string; end: string } | null
}

/** An airport code from the query, upper-cased; null when none is given. */
export const upper = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null

/**
 * The ids of the airports whose ICAO or FAA identifier is `code`; an empty list when none has it,
 * which leaves nothing to serve.
 */
export async function airportIds(req: PayloadRequest, code: string): Promise<string[]> {
  const { docs } = await req.payload.find({
    collection: 'airports',
    // Past access, for the guarded reads (payload 0006).
    overrideAccess: true,
    where: { or: [{ icao: { equals: code } }, { faa: { equals: code } }] },
    pagination: false,
    depth: 0,
    select: {},
    req,
  })
  return docs.map((airport) => airport.id)
}

/** The codes of a record's populated airports. */
export const airportCodes = (airports: unknown): string[] =>
  ((airports ?? []) as (string | AirportIdentifiers)[])
    .filter((airport) => typeof airport === 'object')
    .map((airport) => airportCode(airport as AirportIdentifiers))

/** The codes of a record's populated aircraft classes. */
export const classCodes = (classes: unknown): string[] =>
  ((classes ?? []) as { code?: string }[])
    .filter((aircraftClass) => typeof aircraftClass === 'object')
    .map((aircraftClass) => aircraftClass.code ?? '')

/** A record's navigation requirements, each with its criteria populated. */
export const publicRequirements = (
  requirements: readonly { criteria: unknown; priority?: number | null }[] | null | undefined,
): PublicNavRequirement[] =>
  (requirements ?? []).map(({ criteria, priority }) => ({
    criteria: (criteria as { eramId: string }).eramId.toLowerCase(),
    priority: priority ?? null,
  }))

/** The release ZID last uploaded its file from, whatever another center has uploaded since. */
export async function zidRelease(
  req: PayloadRequest,
  file: CenterFileKey,
): Promise<PublicRoutes['release']> {
  const { centerReleases } = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Past access, for the guarded reads (payload 0006).
    overrideAccess: true,
    depth: 0,
    select: { centerReleases: true },
    req,
  })
  const entry = centerReleases?.find((each) => each.artcc === V1_CENTER && each.file === file)
  return { version: entry?.releaseVersion || null, date: entry?.releaseDate || null }
}

const ended = (end: string, now: Date) => new Date(end).getTime() < now.getTime()

/** Every route but an event route whose end has passed (routing 0007). */
export const notEnded = (now: Date): Where => ({
  or: [{ 'event.end': { exists: false } }, { 'event.end': { greater_than_equal: now } }],
})

/**
 * Every route of ZID's but one this shape can't carry (`src/routing/v1.ts`), and an event route whose
 * end has passed (routing 0007); narrowed by `departure` and `arrival` when given (routing 0008).
 * Airports, classes and criteria are populated in the one read, never one query per route.
 */
export async function routesDocument(req: PayloadRequest): Promise<PublicRoutes> {
  const departure = upper(req.query?.departure)
  const arrival = upper(req.query?.arrival)

  const release = await zidRelease(req, 'adar')

  const now = new Date()
  const and: Where[] = [ofV1Center(), notEnded(now)]
  for (const [field, code] of [
    ['departures', departure],
    ['arrivals', arrival],
  ] as const) {
    if (!code) continue
    const ids = await airportIds(req, code)
    if (ids.length === 0) return { release, routes: [] }
    and.push({ [field]: { in: ids } })
  }

  const { docs } = await req.payload.find({
    collection: 'adars',
    overrideAccess: true,
    where: { and },
    pagination: false,
    sort: 'id',
    depth: 1,
    select: {
      adarId: true,
      publicId: true,
      source: true,
      routeString: true,
      departures: true,
      arrivals: true,
      lowerAltitude: true,
      upperAltitude: true,
      aircraftClasses: true,
      excludedAircraftClasses: true,
      navRequirements: true,
      order: true,
      event: true,
    },
    populate: {
      airports: { icao: true, faa: true },
      'aircraft-classes': { code: true },
      'nav-criteria': { eramId: true },
    },
    req,
  })

  const carried = await v1Carries(req)
  const routes = docs
    .filter((route) => !route.event?.end || !ended(route.event.end, now))
    .filter((route) => carried(route))
    // A silent route has no route string.
    .flatMap((route) => (route.routeString ? [{ ...route, routeString: route.routeString }] : []))
    .map((route): PublicRoute => ({
      id: route.adarId || route.publicId || '',
      source: route.source,
      routeString: route.routeString,
      departures: airportCodes(route.departures),
      arrivals: airportCodes(route.arrivals),
      lowerAltitude: route.lowerAltitude,
      upperAltitude: route.upperAltitude,
      aircraftClasses: classCodes(route.aircraftClasses),
      navRequirements: publicRequirements(route.navRequirements),
      order: route.order ?? null,
      event:
        route.event?.name && route.event.start && route.event.end
          ? {
              name: route.event.name,
              start: new Date(route.event.start).toISOString(),
              end: new Date(route.event.end).toISOString(),
            }
          : null,
    }))
  return { release, routes }
}
