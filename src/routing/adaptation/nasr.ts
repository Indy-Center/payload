import type { Airport as StoredAirport } from '@/payload-types'
import { inArea, isPosition, type ReadPosition, type Rings } from './area'
import { cdrsOf, type CdrFile } from './cdrs'
import { CENTER } from './center'
import { csvFields, csvLines } from './csv'
import { NASR_FILES, type Release } from './form'
import { NotThatFile } from './not-that-file'
import { NotAZip, openZip } from './zip'

/**
 * The FAA's NASR CSV bundle, read for Indy Center's navigation data (ict 0024, 0027): every fix and
 * navaid, every airway of the contiguous US, the departure procedures ZID controls, every arrival
 * procedure, and the CDRs departing ZID. The zip is taken as the FAA publishes it:
 * the CSVs at its top level, each with a header row, read by column name (the CDRs, by `./cdrs`, in
 * column order). Everything else in it is ignored.
 */

const FILES = NASR_FILES
type FileName = (typeof FILES)[number]

const notABundle = (why: string) => new NotThatFile(`That is not a NASR CSV bundle: ${why}`)
const NOTHING_FOR_CENTER = `That NASR bundle has nothing for ${CENTER} in it. Nothing was changed.`

/** A fix as a route lists it: names repeat between regions. */
export type RouteFix = { fixId: string | null; region: string | null }

/** A fix's name and region as one key: fixes in different regions share names. */
export const fixKey = ({
  fixId,
  region,
}: {
  fixId?: string | null
  region?: string | null
}): string => `${fixId ?? ''} ${region ?? ''}`

/** `WAYPOINT` for a fix; the rest for a navaid. ERAM's five kinds. */
export type FixKind = 'WAYPOINT' | 'VOR' | 'TACAN' | 'DME' | 'NDB'

/** Its position is in decimal degrees; a part the file's value can't be read for is a fault. */
export type FixRecord = ReadPosition & {
  fixId: string
  region: string
  kind: FixKind
  name: string
  /** Inside ZID's boundary or within the margin of it. */
  inArea: boolean
}

export type AirwayRecord = {
  airwayId: string
  /** Every fix of the airway, stored as a fix or not, so a route can be followed through it. */
  fixes: RouteFix[]
}

type Transition = { transitionId: string | null; fixes: RouteFix[] }

export type ProcedureRecord = {
  procedureId: string
  rnav: boolean
  commonRoute: RouteFix[]
  airports: { airport: string | null; runwayTransitions: Transition[] }[]
  transitions: Transition[]
}

export type ArrivalRecord = {
  procedureId: string
  rnav: boolean
  airports: string[]
  /** The points every body starts with, from the entry toward the airport. */
  commonRoute: RouteFix[]
  transitions: Transition[]
}

export type FacilityKind = NonNullable<StoredAirport['facilityKind']>

/** What `APT_BASE.csv` says an airport is. */
export type Facility = {
  faa: string
  /** Empty where the file gives none. */
  icao: string
  /** Null for a site type the CMS has no kind for. */
  facilityKind: FacilityKind | null
  publicUse: boolean
}

/** The records of one collection, and how many the bundle has that are not kept. */
export type Kept<Item> = { kept: Item[]; skipped: number }

export type NasrFile = {
  /** The cycle as its date; a bundle has no version. */
  release: Release
  procedures: Kept<ProcedureRecord>
  airways: Kept<AirwayRecord>
  fixes: Kept<FixRecord>
  arrivals: Kept<ArrivalRecord>
  /** The CDRs departing ZID, from the bundle's `CDR.csv`, as the CDR file alone gives them. */
  cdrs: CdrFile
  /** Every airport, heliport and other facility in the country. */
  facilities: Facility[]
  /** Every kept fix that can't be stored, a message each; the upload is refused if there is one. */
  faults: string[]
}

/** The rows of one CSV, each as the columns asked for; refuses a file without one of them. */
function rowsOf<Column extends string>(
  texts: ReadonlyMap<FileName, string>,
  file: FileName,
  columns: readonly Column[],
): Record<Column, string>[] {
  const [header, ...lines] = csvLines(texts.get(file)!)
  const names = header === undefined ? [] : csvFields(header)
  const places = columns.map((column) => {
    const place = names.indexOf(column)
    if (place < 0) throw notABundle(`${file} has no ${column} column.`)
    return place
  })
  return lines.map((line) => {
    const fields = csvFields(line)
    return Object.fromEntries(
      columns.map((column, index) => [column, fields[places[index]] ?? '']),
    ) as Record<Column, string>
  })
}

/** The text of each file read; refuses bytes that are no zip as a zip without the first file. */
function textsOf(bundle: Uint8Array): Map<FileName, string> {
  let read: (name: string) => Buffer | null
  try {
    read = openZip(bundle).read
  } catch (error) {
    if (!(error instanceof NotAZip)) throw error
    read = () => null
  }
  const texts = new Map<FileName, string>()
  for (const file of FILES) {
    const bytes = read(file)
    if (!bytes) throw notABundle(`${file} is missing.`)
    texts.set(file, bytes.toString('utf8'))
  }
  return texts
}

/** A coordinate to six places, as airports are stored; null where it isn't a number. */
function degreesOf(text: string): number | null {
  const value = text === '' ? NaN : Number(text)
  return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null
}

type PositionRow = { LAT_DECIMAL: string; LONG_DECIMAL: string }

const positionOf = (row: PositionRow): ReadPosition => ({
  latitude: degreesOf(row.LAT_DECIMAL),
  longitude: degreesOf(row.LONG_DECIMAL),
})

/** Whether the file gives the row a position, readable or not. */
const givesPosition = (row: PositionRow) => row.LAT_DECIMAL !== '' && row.LONG_DECIMAL !== ''

/** The airports a base row says a procedure serves, as the file gives them. */
const airportsServed = (row: { SERVED_ARPT: string }) =>
  row.SERVED_ARPT.split(/\s+/).filter(Boolean)

/** Rows in `POINT_SEQ` order; rows of one sequence stay in the file's order. */
const inSequence = <Row extends { POINT_SEQ: string }>(rows: readonly Row[]): Row[] =>
  [...rows].sort((a, b) => Number(a.POINT_SEQ) - Number(b.POINT_SEQ))

/** The rows under each key, the keys in the order the file first has them. */
function grouped<Row>(rows: readonly Row[], keyOf: (row: Row) => string): Map<string, Row[]> {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

/** ZID's boundary: a ring for each `ALTITUDE` (`HIGH` and `LOW`). Refuses a bundle without one. */
function boundaryOf(texts: ReadonlyMap<FileName, string>): Rings {
  const rows = rowsOf(texts, 'ARB_SEG.csv', [
    'LOCATION_ID',
    'ALTITUDE',
    'POINT_SEQ',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ]).filter((row) => row.LOCATION_ID === CENTER)
  const rings = [...grouped(rows, (row) => row.ALTITUDE).values()].map((ring) =>
    inSequence(ring).map(positionOf).filter(isPosition),
  )
  if (!rings.some((ring) => ring.length > 0)) throw new NotThatFile(NOTHING_FOR_CENTER)
  return rings
}

/** The kind of each `NAV_TYPE`; a type that isn't a navaid to route by has none. */
const NAVAID_KINDS: Partial<Record<string, FixKind>> = {
  VOR: 'VOR',
  'VOR/DME': 'VOR',
  VORTAC: 'VOR',
  TACAN: 'TACAN',
  DME: 'DME',
  NDB: 'NDB',
  'NDB/DME': 'NDB',
  'MARINE NDB': 'NDB',
}

type Candidate = Omit<FixRecord, 'inArea'>

/**
 * Every fix and navaid that could be kept, fixes first, and the ICAO region of each state.
 * `NAV_BASE.csv` gives a navaid no region, so it takes the one the fixes of its state carry; a
 * navaid in a state with no fix has none and is left out, as is a fix with no id or region. One the
 * file gives no position is no candidate, but such a navaid is still among `navaids`, for its region.
 */
function candidatesOf(texts: ReadonlyMap<FileName, string>) {
  const fixRows = rowsOf(texts, 'FIX_BASE.csv', [
    'EFF_DATE',
    'FIX_ID',
    'ICAO_REGION_CODE',
    'STATE_CODE',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ])
  const regionOfState = new Map<string, string>()
  const candidates: Candidate[] = []
  for (const row of fixRows) {
    const { FIX_ID: fixId, ICAO_REGION_CODE: region, STATE_CODE: state } = row
    if (!fixId || !region) continue
    if (state && !regionOfState.has(state)) regionOfState.set(state, region)
    if (!givesPosition(row)) continue
    candidates.push({ fixId, region, kind: 'WAYPOINT', name: fixId, ...positionOf(row) })
  }

  const navaidRows = rowsOf(texts, 'NAV_BASE.csv', [
    'NAV_ID',
    'NAV_TYPE',
    'NAV_STATUS',
    'NAME',
    'STATE_CODE',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ])
  const navaids: Candidate[] = []
  for (const row of navaidRows) {
    const kind = NAVAID_KINDS[row.NAV_TYPE]
    const region = regionOfState.get(row.STATE_CODE)
    if (!row.NAV_ID || !kind || !region || row.NAV_STATUS === 'SHUTDOWN') continue
    const navaid = { fixId: row.NAV_ID, region, kind, name: row.NAME, ...positionOf(row) }
    navaids.push(navaid)
    if (givesPosition(row)) candidates.push(navaid)
  }

  const cycle = fixRows[0]?.EFF_DATE.replaceAll('/', '-') || null
  return {
    cycle,
    total: fixRows.length + navaidRows.length,
    candidates,
    navaids,
    regionOfState,
  }
}

/** The kind of each `SITE_TYPE_CODE`; any other code has none. */
const FACILITY_KINDS: Partial<Record<string, FacilityKind>> = {
  A: 'airport',
  H: 'heliport',
  S: 'seaplane-base',
  C: 'balloonport',
  G: 'gliderport',
  U: 'ultralight',
}

type Airport = ReadPosition & Facility

/** Each airport by its FAA identifier. */
function airportsOf(texts: ReadonlyMap<FileName, string>): Map<string, Airport> {
  const rows = rowsOf(texts, 'APT_BASE.csv', [
    'ARPT_ID',
    'ICAO_ID',
    'SITE_TYPE_CODE',
    'FACILITY_USE_CODE',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ])
  return new Map(
    rows.map((row) => [
      row.ARPT_ID,
      {
        faa: row.ARPT_ID,
        icao: row.ICAO_ID,
        facilityKind: FACILITY_KINDS[row.SITE_TYPE_CODE] ?? null,
        publicUse: row.FACILITY_USE_CODE === 'PU',
        ...positionOf(row),
      },
    ]),
  )
}

/** The text before a computer code's dot (`BNGLE5` of `BNGLE5.BNGLE`), or all of it. */
const beforeDot = (code: string) => code.split('.')[0]
/** The text after a computer code's dot (`HVQ` of `GIPLE7.HVQ`), or all of it. */
const afterDot = (code: string) => code.slice(code.indexOf('.') + 1)

const sameFix = (a: RouteFix, b: RouteFix) => fixKey(a) === fixKey(b)

/** The longest run of points every body ends with; with one body, the whole of it. */
function commonRouteOf(bodies: readonly RouteFix[][]): RouteFix[] {
  const [first, ...others] = bodies
  if (!first) return []
  let length = 0
  while (
    length < first.length &&
    others.every(
      (body) => length < body.length && sameFix(body.at(-1 - length)!, first.at(-1 - length)!),
    )
  ) {
    length += 1
  }
  return first.slice(first.length - length)
}

/** The longest run of points every body starts with: `commonRouteOf` turned round. */
const commonStartOf = (bodies: readonly RouteFix[][]): RouteFix[] =>
  commonRouteOf(bodies.map((body) => [...body].reverse())).reverse()

/**
 * The ICAO region of a point the file gives none: that of the navaid of that id nearest the airport,
 * or of the first such navaid where the airport has no position.
 */
function regionFinder(
  navaidsById: ReadonlyMap<string, readonly Candidate[]>,
  airport: Airport | undefined,
) {
  return (point: string): string | null => {
    const named = navaidsById.get(point) ?? []
    if (!airport || !isPosition(airport)) return named[0]?.region ?? null
    let nearest: { region: string; distance: number } | null = null
    for (const navaid of named) {
      if (!isPosition(navaid)) continue
      // Only which is nearer matters, so a flat distance in degrees will do.
      const distance = Math.hypot(
        navaid.latitude - airport.latitude,
        navaid.longitude - airport.longitude,
      )
      if (!nearest || distance < nearest.distance) nearest = { region: navaid.region, distance }
    }
    return nearest?.region ?? named[0]?.region ?? null
  }
}

type RouteRow = {
  ROUTE_PORTION_TYPE: string
  ROUTE_NAME: string
  /** Two bodies of an arrival can share a name. */
  BODY_SEQ?: string
  TRANSITION_COMPUTER_CODE: string
  POINT_SEQ: string
  POINT: string
  ICAO_REGION_CODE: string
}

/** Each body and transition of a procedure's rows, with its points in order. */
const routesOf = (rows: readonly RouteRow[], regionOf: (point: string) => string | null) =>
  [
    ...grouped(rows, (row) =>
      [row.ROUTE_PORTION_TYPE, row.ROUTE_NAME, row.BODY_SEQ, row.TRANSITION_COMPUTER_CODE].join(
        '\n',
      ),
    ).values(),
  ].map((points) => ({
    ...points[0],
    fixes: inSequence(points).map((point): RouteFix => ({
      fixId: point.POINT,
      region: point.ICAO_REGION_CODE || regionOf(point.POINT),
    })),
  }))

/**
 * The departure procedures ZID controls that are SIDs. A procedure's points come as one `BODY` for
 * each group of runways, running through the route they share, and one `TRANSITION` for each way
 * out. A vectored procedure has no points, and no airport rows: its airports are those its base row
 * says it serves. Refuses a bundle with none to keep.
 */
function proceduresOf(
  texts: ReadonlyMap<FileName, string>,
  airports: ReadonlyMap<string, Airport>,
  navaids: readonly Candidate[],
): Kept<ProcedureRecord> {
  const base = rowsOf(texts, 'DP_BASE.csv', [
    'ARTCC',
    'RNAV_FLAG',
    'DP_COMPUTER_CODE',
    'GRAPHICAL_DP_TYPE',
    'SERVED_ARPT',
  ])
  const ours = new Map<string, (typeof base)[number]>()
  for (const row of base) {
    const code = row.DP_COMPUTER_CODE
    if (row.ARTCC !== CENTER || row.GRAPHICAL_DP_TYPE !== 'SID' || !beforeDot(code)) continue
    const taken = [...ours.keys()].some((other) => beforeDot(other) === beforeDot(code))
    if (!taken) ours.set(code, row)
  }
  if (ours.size === 0) throw new NotThatFile(NOTHING_FOR_CENTER)

  const routeRows = grouped(
    rowsOf(texts, 'DP_RTE.csv', [
      'DP_COMPUTER_CODE',
      'ROUTE_PORTION_TYPE',
      'ROUTE_NAME',
      'TRANSITION_COMPUTER_CODE',
      'POINT_SEQ',
      'POINT',
      'ICAO_REGION_CODE',
    ]).filter((row) => ours.has(row.DP_COMPUTER_CODE)),
    (row) => row.DP_COMPUTER_CODE,
  )
  const airportRows = grouped(
    rowsOf(texts, 'DP_APT.csv', ['DP_COMPUTER_CODE', 'BODY_NAME', 'ARPT_ID', 'RWY_END_ID']).filter(
      (row) => ours.has(row.DP_COMPUTER_CODE),
    ),
    (row) => row.DP_COMPUTER_CODE,
  )
  const navaidsById = grouped(navaids, ({ fixId }) => fixId)

  const kept = [...ours].map(([code, row]): ProcedureRecord => {
    const served = airportRows.get(code) ?? []
    const airportIds = served.length
      ? [...new Set(served.map((each) => each.ARPT_ID))]
      : airportsServed(row)
    const regionOf = regionFinder(navaidsById, airports.get(airportIds[0]))
    const groups = routesOf(routeRows.get(code) ?? [], regionOf)
    const bodies = groups.filter((group) => group.ROUTE_PORTION_TYPE === 'BODY')
    const commonRoute = commonRouteOf(bodies.map(({ fixes }) => fixes))

    /** A body's points up to and including the first of the common route. */
    const runwayFixes = (bodyName: string): RouteFix[] => {
      const body = bodies.find((each) => each.ROUTE_NAME === bodyName)?.fixes ?? []
      return commonRoute.length ? body.slice(0, body.length - commonRoute.length + 1) : body
    }

    return {
      procedureId: beforeDot(code),
      rnav: row.RNAV_FLAG === 'Y',
      commonRoute,
      airports: airportIds.map((id) => {
        const runways = new Map<string, Transition>()
        for (const each of served) {
          const transitionId = `RW${each.RWY_END_ID}`
          if (each.ARPT_ID !== id || each.RWY_END_ID === 'ALL' || runways.has(transitionId)) {
            continue
          }
          runways.set(transitionId, { transitionId, fixes: runwayFixes(each.BODY_NAME) })
        }
        return { airport: airports.get(id)?.icao || id, runwayTransitions: [...runways.values()] }
      }),
      transitions: groups
        .filter((group) => group.ROUTE_PORTION_TYPE === 'TRANSITION')
        .map(({ TRANSITION_COMPUTER_CODE: transition, fixes }) => ({
          transitionId: afterDot(transition),
          fixes,
        })),
    }
  })
  return { kept, skipped: base.length - kept.length }
}

/**
 * The fixes kept: every candidate, wherever it is (ict 0027), each marked as in ZID's area or not.
 * Of two with one id and region the first is kept. Refuses a bundle with none to keep.
 */
function fixesOf(
  candidates: readonly Candidate[],
  total: number,
  boundary: Rings,
): Kept<FixRecord> {
  const held = new Map<string, FixRecord>()
  for (const candidate of candidates) {
    const key = fixKey(candidate)
    if (held.has(key)) continue
    held.set(key, {
      ...candidate,
      inArea: isPosition(candidate) && inArea(candidate, boundary),
    })
  }
  if (held.size === 0) throw new NotThatFile(NOTHING_FOR_CENTER)
  return { kept: [...held.values()], skipped: total - held.size }
}

/**
 * Every airway of the contiguous US (`AWY_LOCATION` `C`; ids repeat in Hawaii and Alaska), each with
 * every one of its points (ict 0027). A row for where an airway meets the border (`U.S. CANADIAN
 * BORDER-1`, or `U.S.CANADIAN BORDER-2`) is not a fix. NASR gives a navaid on an airway no region,
 * so it takes its state's.
 */
function airwaysOf(
  texts: ReadonlyMap<FileName, string>,
  regionOfState: ReadonlyMap<string, string>,
): Kept<AirwayRecord> {
  const rows = rowsOf(texts, 'AWY_SEG_ALT.csv', [
    'AWY_LOCATION',
    'AWY_ID',
    'POINT_SEQ',
    'FROM_POINT',
    'ICAO_REGION_CODE',
    'STATE_CODE',
  ])
  const total = new Set(rows.map((row) => `${row.AWY_LOCATION} ${row.AWY_ID}`)).size
  const kept = [
    ...grouped(
      rows.filter((row) => row.AWY_LOCATION === 'C' && row.AWY_ID),
      (row) => row.AWY_ID,
    ),
  ].map(([airwayId, points]): AirwayRecord => ({
    airwayId,
    fixes: inSequence(points)
      .filter((point) => point.FROM_POINT && !point.FROM_POINT.startsWith('U.S.'))
      .map((point) => ({
        fixId: point.FROM_POINT,
        region: point.ICAO_REGION_CODE || regionOfState.get(point.STATE_CODE) || null,
      })),
  }))
  return { kept, skipped: total - kept.length }
}

/**
 * Every arrival procedure in the country; of two with one id the first is kept, with the routes of
 * its computer code. `STAR_RTE.csv` gives a `TRANSITION` for each way in and a `BODY` for each group
 * of runways. Only what the bodies share from their start is kept, not the runway branches after it.
 */
function arrivalsOf(
  texts: ReadonlyMap<FileName, string>,
  airports: ReadonlyMap<string, Airport>,
  navaids: readonly Candidate[],
): Kept<ArrivalRecord> {
  const base = rowsOf(texts, 'STAR_BASE.csv', ['RNAV_FLAG', 'STAR_COMPUTER_CODE', 'SERVED_ARPT'])
  const byId = new Map<string, (typeof base)[number]>()
  for (const row of base) {
    const procedureId = afterDot(row.STAR_COMPUTER_CODE)
    if (procedureId && !byId.has(procedureId)) byId.set(procedureId, row)
  }

  const routeRows = grouped(
    rowsOf(texts, 'STAR_RTE.csv', [
      'STAR_COMPUTER_CODE',
      'ROUTE_PORTION_TYPE',
      'ROUTE_NAME',
      'BODY_SEQ',
      'TRANSITION_COMPUTER_CODE',
      'POINT_SEQ',
      'POINT',
      'ICAO_REGION_CODE',
    ]),
    (row) => row.STAR_COMPUTER_CODE,
  )
  const navaidsById = grouped(navaids, ({ fixId }) => fixId)

  const kept = [...byId].map(([procedureId, row]): ArrivalRecord => {
    const served = airportsServed(row)
    const routes = routesOf(
      routeRows.get(row.STAR_COMPUTER_CODE) ?? [],
      regionFinder(navaidsById, airports.get(served[0])),
    )
    return {
      procedureId,
      rnav: row.RNAV_FLAG === 'Y',
      airports: served,
      commonRoute: commonStartOf(
        routes.filter((route) => route.ROUTE_PORTION_TYPE === 'BODY').map(({ fixes }) => fixes),
      ),
      transitions: routes
        .filter((route) => route.ROUTE_PORTION_TYPE === 'TRANSITION')
        .map(({ TRANSITION_COMPUTER_CODE: transition, fixes }) => ({
          transitionId: beforeDot(transition),
          fixes,
        })),
    }
  })
  return { kept, skipped: base.length - kept.length }
}

/** Reads the bundle. */
export function readNasr(bundle: Uint8Array): NasrFile {
  const reading = stagesOf(bundle)
  for (;;) {
    const stage = reading.next()
    if (stage.done) return stage.value
  }
}

/** The same, telling `before` each stage as it starts and waiting for it. */
export async function readNasrInSteps(
  bundle: Uint8Array,
  before: (stage: string) => Promise<void>,
): Promise<NasrFile> {
  const reading = stagesOf(bundle)
  for (;;) {
    const stage = reading.next()
    if (stage.done) return stage.value
    await before(stage.value)
  }
}

/** The reading, stopping to name each stage before it starts. */
function* stagesOf(bundle: Uint8Array): Generator<string, NasrFile> {
  yield 'unzipping'
  const texts = textsOf(bundle)
  yield 'boundary'
  const boundary = boundaryOf(texts)
  yield 'fixes and navaids'
  const { cycle, total, candidates, navaids, regionOfState } = candidatesOf(texts)
  yield 'departure procedures'
  const airports = airportsOf(texts)
  const procedures = proceduresOf(texts, airports, navaids)
  yield `which of ${candidates.length} fixes are in the area`
  const fixes = fixesOf(candidates, total, boundary)
  yield 'airways'
  const airways = airwaysOf(texts, regionOfState)
  yield 'arrivals'
  const arrivals = arrivalsOf(texts, airports, navaids)
  yield 'CDRs'
  const cdrs = cdrsOf(texts.get('CDR.csv')!, CENTER)
  if (cdrs.cdrs.length === 0) throw new NotThatFile(NOTHING_FOR_CENTER)

  const unreadable = fixes.kept.filter((fix) => !isPosition(fix))
  const faults = [...new Set(unreadable.map(({ fixId }) => fixId))].map(
    (fixId) => `Fix ${fixId} has a position the CMS can't read.`,
  )
  const release = { version: null, date: cycle }
  const facilities = [...airports.values()]
  return { release, procedures, airways, fixes, arrivals, cdrs, facilities, faults }
}
