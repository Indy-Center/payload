import type { PayloadRequest } from 'payload'
import { lineExcludes } from '@/routing/v1'
import {
  airportCodes,
  airportIds,
  classCodes,
  publicRequirements,
  upper,
  type PublicNavRequirement,
} from './routes'
import { v1Carries } from './v1-gaps'

/**
 * What `GET /api/routing/v1/adrs` serves: ERAM's adapted departure routes, with the ADR release
 * they came from. A contract with ICT: it is written here, not taken from `payload-types` (payload
 * decision 0006, ict decisions 0008, 0018 and 0019).
 */
export type PublicAdrs = {
  /** The ADR file the records came from; both null before any upload. */
  release: { version: string | null; date: string | null }
  adrs: PublicAdr[]
}

/** One record, as the file gives it; the rules for applying it are the reader's. */
export type PublicAdr = {
  /** The ADR id. */
  id: string
  /** Departure airport codes: the ICAO identifier, else the FAA one. */
  airports: string[]
  /** Feet, inclusive. */
  lowerAltitude: number
  /** Feet, inclusive. */
  upperAltitude: number
  /** Aircraft class codes; empty means any aircraft. */
  aircraftClasses: string[]
  navRequirements: PublicNavRequirement[]
  /** Lower is preferred. */
  order: number
  autoRouteLimit: number | null
  /** Null on a silent record. */
  routeString: string | null
  silentRouteString: string | null
  clearanceText: string | null
  procedure: string | null
  contentCriteria: string[]
  transitionFixes: {
    fix: string
    kind: 'explicit' | 'implicit' | 'append'
    index: number | null
    procedure: string | null
  }[]
  crossingLines: {
    id: string
    transitionFix: string
    /** Nautical miles along the route from the airport. */
    distance: number
    lowerAltitude: number
    upperAltitude: number
    /** The file's own identifiers. */
    airports: string[]
    /** Class codes; empty means any aircraft. */
    aircraftClasses: string[]
    applicability: 'direct' | 'adapted' | 'direct-or-adapted'
    prefersLine: boolean
    routeList: { kind: 'required' | 'prohibited'; routes: { type: string; id: string }[] } | null
    /** Decimal degrees, north and east positive. */
    points: { latitude: number; longitude: number }[]
  }[]
}

/**
 * Every ADR, narrowed by `departure` when given, but one this shape can't carry
 * (`src/routing/v1.ts`), and without a crossing line it can't. A record whose altitudes no flight
 * can be in is served like any other (ict 0018).
 *
 * The collection leaves optional some fields the contract doesn't. The upload, the only writer,
 * refuses a file that lacks a transition fix's kind or a line's distance, altitudes, applicability
 * or point coordinates. A fix's name, a line's id and transition fix, and a listed route's type and
 * id are not checked: they are served as stored, `''` where the file lacks one.
 */
export async function adrsDocument(req: PayloadRequest): Promise<PublicAdrs> {
  const departure = upper(req.query?.departure)

  const data = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Past access, for the guarded read (payload 0006).
    overrideAccess: true,
    depth: 0,
    select: { adr: { releaseVersion: true, releaseDate: true } },
    req,
  })
  const release = {
    version: data.adr?.releaseVersion || null,
    date: data.adr?.releaseDate || null,
  }

  const ids = departure ? await airportIds(req, departure) : null
  if (ids?.length === 0) return { release, adrs: [] }

  const { docs } = await req.payload.find({
    collection: 'adrs',
    overrideAccess: true,
    where: ids ? { airports: { in: ids } } : {},
    pagination: false,
    sort: ['order', 'adrId'],
    depth: 1,
    populate: {
      airports: { icao: true, faa: true },
      'aircraft-classes': { code: true },
      'nav-criteria': { eramId: true },
    },
    req,
  })

  const carried = await v1Carries(req)
  const served = docs.filter((record) => carried(record))
  const adrs = served.map((record): PublicAdr => ({
    id: record.adrId,
    airports: airportCodes(record.airports),
    lowerAltitude: record.lowerAltitude,
    upperAltitude: record.upperAltitude,
    aircraftClasses: classCodes(record.aircraftClasses),
    navRequirements: publicRequirements(record.navRequirements),
    order: record.order,
    autoRouteLimit: record.autoRouteLimit ?? null,
    routeString: record.routeString || null,
    silentRouteString: record.silentRouteString || null,
    clearanceText: record.clearanceText || null,
    procedure: record.procedure || null,
    contentCriteria: record.contentCriteria ?? [],
    transitionFixes: (record.transitionFixes ?? []).map((transition) => ({
      fix: transition.fix ?? '',
      kind: transition.kind!,
      index: transition.index ?? null,
      procedure: transition.procedure || null,
    })),
    crossingLines: (record.crossingLines ?? [])
      .filter((line) => !lineExcludes(line))
      .map((line) => ({
        id: line.lineId ?? '',
        transitionFix: line.transitionFix ?? '',
        distance: line.distance!,
        lowerAltitude: line.lowerAltitude!,
        upperAltitude: line.upperAltitude!,
        airports: line.airports ?? [],
        aircraftClasses: (line.classCriteria ?? []).map(({ code }) => code),
        applicability: line.applicability!,
        prefersLine: line.prefersLine ?? false,
        routeList: line.routeListKind
          ? {
              kind: line.routeListKind,
              routes: (line.routeList ?? []).map((listed) => ({
                type: listed.type ?? '',
                id: listed.routeId ?? '',
              })),
            }
          : null,
        points: (line.points ?? []).map((point) => ({
          latitude: point.latitude!,
          longitude: point.longitude!,
        })),
      })),
  }))
  return { release, adrs }
}
