import type { PayloadRequest } from 'payload'
import { airportCodes, notEnded } from '@/public/routes'
import {
  centerReleases,
  classCriteria,
  ierrCriteria,
  NAMED,
  type CenterRelease,
  type ClassCriterion,
  type IerrCriterion,
} from './records'

/**
 * What `GET /api/routing/v2/adars` serves: every center's ADARs in the files' terms, and the RMT,
 * manual and event routes beside them, told apart by `source`. A contract with ICT, written here and
 * not taken from `payload-types`.
 */
export type AdarsV2 = {
  /** One for each center that has uploaded an ADAR.xml, by center. */
  releases: CenterRelease[]
  adars: AdarV2[]
}

export type AdarV2 = {
  /** The center whose file it is from; a manual or event route's is its maker's. */
  artcc: string
  /** Stable, and unique within its center: the ADAR id, else an id of ours. */
  id: string
  source: 'adar' | 'rmt' | 'manual'
  /** Airport codes: the ICAO identifier, else the FAA one. */
  departures: string[]
  arrivals: string[]
  /** Feet, inclusive. */
  lowerAltitude: number
  /** Feet, inclusive. */
  upperAltitude: number
  /** Lower is preferred; null only on an event route. */
  order: number | null
  /** The window of an event route, ISO 8601 in UTC; null on every other route. */
  event: { name: string; start: string; end: string } | null
  /** Null on a silent record, which has `silentRouteString` in its place. */
  routeString: string | null
  silentRouteString: string | null
  clearanceSupportAlphas: string | null
  autoRouteLimit: number | null
  classCriteria: ClassCriterion[]
  ierrCriteria: IerrCriterion[]
  /** In the dotted form, as `routeString` is; empty where the record has none. */
  departureContentCriteria: string[]
  destinationContentCriteria: string[]
}

/** Every route but an event route whose end has passed (routing 0007). */
export async function adarsV2(req: PayloadRequest): Promise<AdarsV2> {
  const { docs } = await req.payload.find({
    collection: 'adars',
    // Past access, for the guarded reads (payload 0006).
    overrideAccess: true,
    where: notEnded(new Date()),
    pagination: false,
    sort: 'id',
    depth: 1,
    select: {
      artcc: true,
      adarId: true,
      publicId: true,
      source: true,
      departures: true,
      arrivals: true,
      lowerAltitude: true,
      upperAltitude: true,
      order: true,
      event: true,
      routeString: true,
      silentRouteString: true,
      clearanceText: true,
      autoRouteLimit: true,
      aircraftClasses: true,
      excludedAircraftClasses: true,
      navRequirements: true,
      departureContentCriteria: true,
      destinationContentCriteria: true,
    },
    populate: { airports: { icao: true, faa: true }, ...NAMED },
    req,
  })

  const adars = docs.map((route): AdarV2 => ({
    artcc: route.artcc,
    id: route.adarId || route.publicId || '',
    source: route.source,
    departures: airportCodes(route.departures),
    arrivals: airportCodes(route.arrivals),
    lowerAltitude: route.lowerAltitude,
    upperAltitude: route.upperAltitude,
    order: route.order ?? null,
    event:
      route.event?.name && route.event.start && route.event.end
        ? {
            name: route.event.name,
            start: new Date(route.event.start).toISOString(),
            end: new Date(route.event.end).toISOString(),
          }
        : null,
    routeString: route.routeString || null,
    silentRouteString: route.silentRouteString || null,
    clearanceSupportAlphas: route.clearanceText || null,
    autoRouteLimit: route.autoRouteLimit ?? null,
    classCriteria: classCriteria(route),
    ierrCriteria: ierrCriteria(route.navRequirements),
    departureContentCriteria: route.departureContentCriteria ?? [],
    destinationContentCriteria: route.destinationContentCriteria ?? [],
  }))
  return { releases: await centerReleases(req, 'adar'), adars }
}
