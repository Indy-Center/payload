import type { PayloadRequest } from 'payload'

/**
 * What `GET /api/public/v1/fixes`, `/airways` and `/departure-procedures` serve, with their guarded
 * twins and the guarded-only `/api/routing/v1/arrival-procedures`: navigation data from the FAA's
 * NASR bundle, each with the cycle it was uploaded from. Contracts with apps we don't deploy: they
 * are written here, not taken from `payload-types` (payload decision 0005, ict decisions 0008, 0018,
 * 0020, 0024 and 0027).
 *
 * The collections leave optional some fields the contracts don't. The upload, the only writer,
 * refuses a fix whose position it can't read and keeps none without an id, region and position. It doesn't
 * check a procedure's airport and transition ids, or the fixes a route lists; a missing string is
 * served as `''`.
 */

/** The NASR cycle the records came from: its effective date, null before any upload. */
type Release = { version: null; date: string | null }

/** A fix as a route names it: fixes in different regions share names. */
type FixRef = { fix: string; region: string }

export type PublicFixes = {
  release: Release
  fixes: {
    fix: string
    region: string
    /** `WAYPOINT`, or a navaid: `VOR`, `TACAN`, `DME` or `NDB`. */
    kind: string
    /** Decimal degrees, north positive. */
    latitude: number
    /** East positive. */
    longitude: number
    /** True inside ZID's boundary or within `AREA_MARGIN_NMI` of it. */
    inArea: boolean
  }[]
}

export type PublicAirways = {
  release: Release
  airways: { id: string; fixes: FixRef[] }[]
}

export type PublicDepartureProcedures = {
  release: Release
  procedures: {
    id: string
    /** NASR's RNAV flag for the procedure. */
    rnav: boolean
    commonRoute: FixRef[]
    airports: { airport: string; runwayTransitions: { id: string; fixes: FixRef[] }[] }[]
    transitions: { id: string; fixes: FixRef[] }[]
  }[]
}

/** Served to ICT alone: there is no public read of arrivals. */
export type RoutingArrivalProcedures = {
  release: Release
  procedures: {
    id: string
    /** NASR's RNAV flag for the procedure. */
    rnav: boolean
    airports: string[]
    commonRoute: FixRef[]
    transitions: { id: string; fixes: FixRef[] }[]
  }[]
}

/** The cycle of the NASR bundle a collection was last uploaded from. */
async function releaseOf(
  req: PayloadRequest,
  group: 'fixes' | 'airways' | 'departureProcedures' | 'arrivalProcedures',
): Promise<Release> {
  const data = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Every read in this file goes past access: for the public reads (payload 0005) and the
    // guarded ones (payload 0006), `arrival-procedures` being guarded only.
    overrideAccess: true,
    depth: 0,
    select: { [group]: { releaseDate: true } },
    req,
  })
  return { version: null, date: data[group]?.releaseDate || null }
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

/**
 * The names a query's `ids` lists, comma-separated or as repeated values: trimmed, upper-cased,
 * each once. Undefined without `ids`.
 */
function namesOf(ids: unknown): string[] | undefined {
  if (ids === undefined) return undefined
  const names = String(ids)
    .split(',')
    .map((name) => name.trim().toUpperCase())
  return [...new Set(names.filter(Boolean))]
}

/**
 * Every fix. `?inArea=true` keeps only those in ZID's area; any other value of it is as none, with
 * no refusal. `?ids=` keeps only the fixes of the names it lists, in every region, and none where
 * it lists no name. With both, both apply (ict 0027).
 */
export async function fixesDocument(req: PayloadRequest): Promise<PublicFixes> {
  const release = await releaseOf(req, 'fixes')
  const names = namesOf(req.query?.ids)
  // An empty `in` list is not relied on to match nothing: there is nothing to ask for.
  if (names?.length === 0) return { release, fixes: [] }
  const { docs } = await req.payload.find({
    collection: 'fixes',
    overrideAccess: true,
    where: {
      ...(req.query?.inArea === 'true' && { inArea: { equals: true } }),
      ...(names && { fixId: { in: names } }),
    },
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
  const release = await releaseOf(req, 'airways')
  const { docs } = await req.payload.find({
    collection: 'airways',
    overrideAccess: true,
    pagination: false,
    sort: 'airwayId',
    select: { airwayId: true, fixes: { fixId: true, region: true } },
    depth: 0,
    req,
  })
  return {
    release,
    airways: docs.map((record) => ({ id: record.airwayId, fixes: fixRefs(record.fixes) })),
  }
}

/** Every departure procedure. */
export async function departureProceduresDocument(
  req: PayloadRequest,
): Promise<PublicDepartureProcedures> {
  const release = await releaseOf(req, 'departureProcedures')
  const fixes = { fixId: true, region: true } as const
  const { docs } = await req.payload.find({
    collection: 'departure-procedures',
    overrideAccess: true,
    pagination: false,
    sort: 'procedureId',
    select: {
      procedureId: true,
      rnav: true,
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
      rnav: record.rnav ?? false,
      commonRoute: fixRefs(record.commonRoute),
      airports: (record.airports ?? []).map((served) => ({
        airport: served.airport ?? '',
        runwayTransitions: transitions(served.runwayTransitions),
      })),
      transitions: transitions(record.transitions),
    })),
  }
}

/** Every arrival procedure. */
export async function arrivalProceduresDocument(
  req: PayloadRequest,
): Promise<RoutingArrivalProcedures> {
  const release = await releaseOf(req, 'arrivalProcedures')
  const fixes = { fixId: true, region: true } as const
  const { docs } = await req.payload.find({
    collection: 'arrival-procedures',
    overrideAccess: true,
    pagination: false,
    sort: 'procedureId',
    select: {
      procedureId: true,
      rnav: true,
      airports: true,
      commonRoute: fixes,
      transitions: { transitionId: true, fixes },
    },
    depth: 0,
    req,
  })
  return {
    release,
    procedures: docs.map((record) => ({
      id: record.procedureId,
      rnav: record.rnav ?? false,
      airports: record.airports ?? [],
      commonRoute: fixRefs(record.commonRoute),
      transitions: transitions(record.transitions),
    })),
  }
}
