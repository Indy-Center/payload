import type { PayloadRequest } from 'payload'
import { airportCodes } from '@/public/routes'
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
 * What `GET /api/routing/v2/adrs` serves: every center's adapted departure routes, in the files'
 * terms. A contract with ICT, written here and not taken from `payload-types`.
 */
export type AdrsV2 = {
  /** One for each center that has uploaded an ADR.xml, by center. */
  releases: CenterRelease[]
  adrs: AdrV2[]
}

/** One record, as the file gives it; the rules for applying it are the reader's. */
export type AdrV2 = {
  /** The center whose file it is from. */
  artcc: string
  /** The ADR id, unique within its center. */
  id: string
  /** Departure airport codes: the ICAO identifier, else the FAA one. */
  airports: string[]
  /** Feet, inclusive. */
  lowerAltitude: number
  /** Feet, inclusive. */
  upperAltitude: number
  /** Lower is preferred. */
  order: number
  autoRouteLimit: number | null
  /** Null on a silent record, which has `silentRouteString` in its place. */
  routeString: string | null
  silentRouteString: string | null
  clearanceSupportAlphas: string | null
  procedure: string | null
  classCriteria: ClassCriterion[]
  ierrCriteria: IerrCriterion[]
  /** In the dotted form, as `routeString` is; empty where the record has none. */
  contentCriteria: string[]
  transitionFixes: {
    fix: string
    kind: 'explicit' | 'implicit' | 'append'
    index: number | null
    procedure: string | null
  }[]
  crossingLines: CrossingLineV2[]
}

export type CrossingLineV2 = {
  id: string
  transitionFix: string
  /** Nautical miles along the route from the airport. */
  distance: number
  lowerAltitude: number
  upperAltitude: number
  /** The file's own identifiers. */
  airports: string[]
  /** The line's own list, not its record's. */
  classCriteria: ClassCriterion[]
  applicability: 'direct' | 'adapted' | 'direct-or-adapted'
  prefersLine: boolean
  routeList: { kind: 'required' | 'prohibited'; routes: { type: string; id: string }[] } | null
  /** Decimal degrees, north and east positive. */
  points: { latitude: number; longitude: number }[]
}

/**
 * Every ADR. The collection leaves optional some fields the contract doesn't. The upload, the only
 * writer, refuses a file that lacks a transition fix's kind or a line's distance, altitudes,
 * applicability or point coordinates. A fix's name, a line's id and transition fix, and a listed
 * route's type and id are not checked: they are served as stored, `''` where the file lacks one.
 */
export async function adrsV2(req: PayloadRequest): Promise<AdrsV2> {
  const { docs } = await req.payload.find({
    collection: 'adrs',
    // Past access, for the guarded reads (payload 0006).
    overrideAccess: true,
    pagination: false,
    sort: ['order', 'adrId', 'artcc'],
    depth: 1,
    populate: { airports: { icao: true, faa: true }, ...NAMED },
    req,
  })

  const adrs = docs.map((record): AdrV2 => ({
    artcc: record.artcc,
    id: record.adrId,
    airports: airportCodes(record.airports),
    lowerAltitude: record.lowerAltitude,
    upperAltitude: record.upperAltitude,
    order: record.order,
    autoRouteLimit: record.autoRouteLimit ?? null,
    routeString: record.routeString || null,
    silentRouteString: record.silentRouteString || null,
    clearanceSupportAlphas: record.clearanceText || null,
    procedure: record.procedure || null,
    classCriteria: classCriteria(record),
    ierrCriteria: ierrCriteria(record.navRequirements),
    contentCriteria: record.contentCriteria ?? [],
    transitionFixes: (record.transitionFixes ?? []).map((transition) => ({
      fix: transition.fix ?? '',
      kind: transition.kind!,
      index: transition.index ?? null,
      procedure: transition.procedure || null,
    })),
    crossingLines: (record.crossingLines ?? []).map((line) => ({
      id: line.lineId ?? '',
      transitionFix: line.transitionFix ?? '',
      distance: line.distance!,
      lowerAltitude: line.lowerAltitude!,
      upperAltitude: line.upperAltitude!,
      airports: line.airports ?? [],
      classCriteria: (line.classCriteria ?? []).map(({ facility, code, excluded }) => ({
        facility: facility || null,
        id: code,
        isExcluded: excluded ?? false,
      })),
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
  return { releases: await centerReleases(req, 'adr'), adrs }
}
