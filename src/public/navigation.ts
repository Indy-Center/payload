import type { PayloadRequest } from 'payload'

/**
 * What `GET /api/public/v1/fixes`, `/airways` and `/departure-procedures` serve: the navigation
 * data of Indy Center's area, each with the release of its own file. Contracts with apps we don't
 * deploy: they are written here, not taken from `payload-types` (payload decision 0005, ict
 * decisions 0008, 0018, 0020 and 0023).
 *
 * The collections leave optional some fields the contracts don't. The upload, the only writer,
 * refuses a fix whose position it can't read and keeps none without an id and region. It doesn't
 * check a fix's type, a procedure's airport and transition ids, or the fixes a route lists; a
 * missing string is served as `''`. An airway with no altitude limits in ERAM's file is served
 * with nulls.
 */

/** The file the records came from; both null before any upload or when not stated. */
type Release = { version: string | null; date: string | null }

/** A fix as a route names it: fixes in different regions share names. */
type FixRef = { fix: string; region: string }

export type PublicFixes = {
  release: Release
  fixes: {
    fix: string
    region: string
    kind: string
    /** Decimal degrees, north positive. */
    latitude: number
    /** East positive. */
    longitude: number
    /** True inside ERAM's area of interest for Indy Center; false for a fix kept because a route names it. */
    inArea: boolean
  }[]
}

export type PublicAirways = {
  release: Release
  airways: {
    id: string
    /** Null where ERAM's file gives no limit. */
    lowerAltitude: number | null
    /** Null where ERAM's file gives no limit. */
    upperAltitude: number | null
    fixes: FixRef[]
  }[]
}

export type PublicDepartureProcedures = {
  release: Release
  procedures: {
    id: string
    /** ERAM criteria names as its file gives them, such as RNAV-DEPARTURE; empty means none. */
    navCriteria: string[]
    commonRoute: FixRef[]
    airports: { airport: string; runwayTransitions: { id: string; fixes: FixRef[] }[] }[]
    transitions: { id: string; fixes: FixRef[] }[]
  }[]
}

async function releaseOf(req: PayloadRequest, file: 'fix' | 'airway' | 'dp'): Promise<Release> {
  const data = await req.payload.findGlobal({
    slug: 'adaptation-data',
    depth: 0,
    select: { [file]: { releaseVersion: true, releaseDate: true } },
    req,
  })
  return {
    version: data[file]?.releaseVersion || null,
    date: data[file]?.releaseDate || null,
  }
}

const fixRefs = (fixes?: { fixId?: string | null; region?: string | null }[] | null): FixRef[] =>
  (fixes ?? []).map((fix) => ({ fix: fix.fixId ?? '', region: fix.region ?? '' }))

const transitions = (
  stored?: { transitionId?: string | null; fixes?: Parameters<typeof fixRefs>[0] }[] | null,
) =>
  (stored ?? []).map((transition) => ({
    id: transition.transitionId ?? '',
    fixes: fixRefs(transition.fixes),
  }))

/** Every fix. */
export async function fixesDocument(req: PayloadRequest): Promise<PublicFixes> {
  const release = await releaseOf(req, 'fix')
  const { docs } = await req.payload.find({
    collection: 'fixes',
    pagination: false,
    sort: ['fixId', 'region'],
    select: {
      fixId: true,
      region: true,
      kind: true,
      latitude: true,
      longitude: true,
      inArea: true,
    },
    depth: 0,
    req,
  })
  return {
    release,
    fixes: docs.map((record) => ({
      fix: record.fixId,
      region: record.region ?? '',
      kind: record.kind ?? '',
      latitude: record.latitude!,
      longitude: record.longitude!,
      inArea: record.inArea ?? false,
    })),
  }
}

/** Every airway. */
export async function airwaysDocument(req: PayloadRequest): Promise<PublicAirways> {
  const release = await releaseOf(req, 'airway')
  const { docs } = await req.payload.find({
    collection: 'airways',
    pagination: false,
    sort: 'airwayId',
    select: {
      airwayId: true,
      lowerAltitude: true,
      upperAltitude: true,
      fixes: { fixId: true, region: true },
    },
    depth: 0,
    req,
  })
  return {
    release,
    airways: docs.map((record) => ({
      id: record.airwayId,
      lowerAltitude: record.lowerAltitude ?? null,
      upperAltitude: record.upperAltitude ?? null,
      fixes: fixRefs(record.fixes),
    })),
  }
}

/** Every departure procedure. */
export async function departureProceduresDocument(
  req: PayloadRequest,
): Promise<PublicDepartureProcedures> {
  const release = await releaseOf(req, 'dp')
  const fixes = { fixId: true, region: true } as const
  const { docs } = await req.payload.find({
    collection: 'departure-procedures',
    pagination: false,
    sort: 'procedureId',
    select: {
      procedureId: true,
      navCriteria: true,
      commonRoute: fixes,
      airports: { airport: true, runwayTransitions: { transitionId: true, fixes } },
      transitions: { transitionId: true, fixes },
    },
    depth: 0,
    req,
  })
  return {
    release,
    procedures: docs.map((record) => ({
      id: record.procedureId,
      navCriteria: record.navCriteria ?? [],
      commonRoute: fixRefs(record.commonRoute),
      airports: (record.airports ?? []).map((served) => ({
        airport: served.airport ?? '',
        runwayTransitions: transitions(served.runwayTransitions),
      })),
      transitions: transitions(record.transitions),
    })),
  }
}
