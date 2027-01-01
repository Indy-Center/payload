import type { PayloadRequest } from 'payload'
import { routesDocument, type PublicRoute, type PublicRoutes } from '@/public/routes'
import { airportCode } from './airport'

/**
 * What `GET /api/routing/v1/adars` serves: the body `routesDocument` builds, with its one key
 * renamed (payload decision 0006). RMT, manual and event routes are in it too, told apart by
 * `source`. A contract with ICT, written here and not taken from `payload-types`.
 */
export type RoutingAdars = {
  release: PublicRoutes['release']
  adars: PublicRoute[]
}

/** `routesDocument`'s routes, `departure` and `arrival` filters included. */
export async function adarsDocument(req: PayloadRequest): Promise<RoutingAdars> {
  const { release, routes } = await routesDocument(req)
  return { release, adars: routes }
}

/**
 * What `GET /api/routing/v1/airports` serves. A contract with ICT, written here and not taken from
 * `payload-types`.
 */
export type RoutingAirports = { airports: RoutingAirport[] }

/** One airport that has a position. */
export type RoutingAirport = {
  /** The ICAO identifier, else the FAA one. */
  code: string
  /** The FAA identifier; null when it has none. */
  faa: string | null
  /** The ICAO identifier; null when it has none. */
  icao: string | null
  /** Null when none is written. */
  name: string | null
  /** Decimal degrees, north positive. */
  latitude: number
  /** Decimal degrees, east positive. */
  longitude: number
  /** The owning center as `Airport.xml` gives it, upper-case; null when it has none. */
  artcc: string | null
}

/** Every airport that has both a latitude and a longitude, whatever its `artcc`. */
export async function airportsDocument(req: PayloadRequest): Promise<RoutingAirports> {
  const { docs } = await req.payload.find({
    collection: 'airports',
    // Past access: ICT reads this by its token, with no account (payload 0006).
    overrideAccess: true,
    where: { and: [{ latitude: { exists: true } }, { longitude: { exists: true } }] },
    pagination: false,
    sort: 'code',
    depth: 0,
    select: { icao: true, faa: true, name: true, latitude: true, longitude: true, artcc: true },
    req,
  })
  const airports: RoutingAirport[] = []
  for (const airport of docs) {
    if (airport.latitude == null || airport.longitude == null) continue
    airports.push({
      code: airportCode(airport),
      faa: airport.faa || null,
      icao: airport.icao || null,
      name: airport.name || null,
      latitude: airport.latitude,
      longitude: airport.longitude,
      artcc: airport.artcc?.toUpperCase() || null,
    })
  }
  return { airports }
}
