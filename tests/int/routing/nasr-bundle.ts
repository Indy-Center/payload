import { crc32, deflateRawSync } from 'node:zlib'

/**
 * A made-up NASR CSV bundle for the upload's tests, zipped here: the layout is the FAA's, and every
 * id, name, state, region and position in it is invented (`fixtures/README.md` describes it). The
 * center is ZID because the reader keeps only ZID's; its made-up boundary is nowhere near it.
 */

type Row = Record<string, string | number>
export type Tables = Record<keyof typeof COLUMNS, Row[]>

/** The columns each file's header has here: those the reader needs and one it doesn't. */
const COLUMNS = {
  'FIX_BASE.csv': [
    'EFF_DATE',
    'FIX_ID',
    'ICAO_REGION_CODE',
    'STATE_CODE',
    'COUNTRY_CODE',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ],
  'NAV_BASE.csv': [
    'EFF_DATE',
    'NAV_ID',
    'NAV_TYPE',
    'STATE_CODE',
    'NAV_STATUS',
    'NAME',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ],
  'APT_BASE.csv': [
    'EFF_DATE',
    'SITE_TYPE_CODE',
    'ARPT_ID',
    'FACILITY_USE_CODE',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
    'ICAO_ID',
  ],
  'ARB_SEG.csv': [
    'EFF_DATE',
    'LOCATION_ID',
    'ALTITUDE',
    'TYPE',
    'POINT_SEQ',
    'LAT_DECIMAL',
    'LONG_DECIMAL',
  ],
  'AWY_SEG_ALT.csv': [
    'EFF_DATE',
    'AWY_LOCATION',
    'AWY_ID',
    'POINT_SEQ',
    'FROM_POINT',
    'ICAO_REGION_CODE',
    'STATE_CODE',
  ],
  'DP_BASE.csv': [
    'EFF_DATE',
    'DP_NAME',
    'ARTCC',
    'RNAV_FLAG',
    'DP_COMPUTER_CODE',
    'GRAPHICAL_DP_TYPE',
    'SERVED_ARPT',
  ],
  'DP_RTE.csv': [
    'EFF_DATE',
    'DP_COMPUTER_CODE',
    'ROUTE_PORTION_TYPE',
    'ROUTE_NAME',
    'TRANSITION_COMPUTER_CODE',
    'POINT_SEQ',
    'POINT',
    'ICAO_REGION_CODE',
  ],
  'DP_APT.csv': ['EFF_DATE', 'DP_COMPUTER_CODE', 'BODY_NAME', 'ARPT_ID', 'RWY_END_ID'],
  'STAR_BASE.csv': ['EFF_DATE', 'ARRIVAL_NAME', 'RNAV_FLAG', 'STAR_COMPUTER_CODE', 'SERVED_ARPT'],
  'STAR_RTE.csv': [
    'EFF_DATE',
    'STAR_COMPUTER_CODE',
    'ARTCC',
    'ROUTE_PORTION_TYPE',
    'ROUTE_NAME',
    'BODY_SEQ',
    'TRANSITION_COMPUTER_CODE',
    'POINT_SEQ',
    'POINT',
    'ICAO_REGION_CODE',
  ],
  // The CDR file's columns in its own order, which is how it is read, and the bundle's `Length`.
  'CDR.csv': [
    'RCode',
    'Orig',
    'Dest',
    'DepFix',
    'Route String',
    'DCNTR',
    'ACNTR',
    'TCNTRs',
    'CoordReq',
    'Play',
    'NavEqp',
    'Length',
  ],
} as const

export type FileName = keyof typeof COLUMNS
export const FILE_NAMES = Object.keys(COLUMNS) as FileName[]

/** The made-up cycle's effective date, as the FAA writes it. */
const EFF_DATE = '2027/01/14'
export const CYCLE = '2027-01-14'

/** A degree of latitude is 60.04 nautical miles on the reader's sphere. */
const degreesNorth = (nmi: number) => Math.round((nmi / 60.04) * 1e6) / 1e6

/** A ring's rows from its corners; the file lists them out of order. */
const ring = (altitude: string, corners: [number, number][]): Row[] =>
  corners
    .map(([LAT_DECIMAL, LONG_DECIMAL], index) => ({
      LOCATION_ID: 'ZID',
      ALTITUDE: altitude,
      TYPE: 'ARTCC',
      POINT_SEQ: (index + 1) * 10,
      LAT_DECIMAL,
      LONG_DECIMAL,
    }))
    .reverse()

const fix = (
  FIX_ID: string,
  region: string,
  state: string,
  lat: number | '',
  lon: number,
): Row => ({
  FIX_ID,
  ICAO_REGION_CODE: region,
  STATE_CODE: state,
  COUNTRY_CODE: 'XX',
  LAT_DECIMAL: lat,
  LONG_DECIMAL: lon,
})

const navaid = (
  NAV_ID: string,
  NAV_TYPE: string,
  state: string,
  NAME: string,
  lat: number,
  lon: number,
  NAV_STATUS = 'OPERATIONAL IFR',
): Row => ({
  NAV_ID,
  NAV_TYPE,
  STATE_CODE: state,
  NAV_STATUS,
  NAME,
  LAT_DECIMAL: lat,
  LONG_DECIMAL: lon,
})

/** An airport or another facility, with its site type (`A`, `H`, …) and use (`PU` or `PR`). */
const facility = (
  ARPT_ID: string,
  ICAO_ID: string,
  SITE_TYPE_CODE: string,
  FACILITY_USE_CODE: string,
  lat: number,
  lon: number,
): Row => ({
  SITE_TYPE_CODE,
  ARPT_ID,
  FACILITY_USE_CODE,
  LAT_DECIMAL: lat,
  LONG_DECIMAL: lon,
  ICAO_ID,
})

/** The points of one body or transition of a procedure, each a name and a region. */
const route = (
  code: string,
  portion: 'BODY' | 'TRANSITION',
  name: string,
  transition: string,
  points: [string, string][],
): Row[] =>
  points.map(([POINT, region], index) => ({
    DP_COMPUTER_CODE: code,
    ROUTE_PORTION_TYPE: portion,
    ROUTE_NAME: name,
    TRANSITION_COMPUTER_CODE: transition,
    POINT_SEQ: (index + 1) * 10,
    POINT,
    ICAO_REGION_CODE: region,
  }))

/** The points of one body or transition of an arrival, from the entry toward the airport. */
export const arrivalRoute = (
  code: string,
  portion: 'BODY' | 'TRANSITION',
  name: string,
  transition: string,
  points: [string, string][],
  bodySequence = 1,
): Row[] =>
  points.map(([POINT, region], index) => ({
    STAR_COMPUTER_CODE: code,
    ROUTE_PORTION_TYPE: portion,
    ROUTE_NAME: name,
    BODY_SEQ: bodySequence,
    TRANSITION_COMPUTER_CODE: transition,
    POINT_SEQ: (index + 1) * 10,
    POINT,
    ICAO_REGION_CODE: region,
  }))

const airwayPoints = (id: string, location: string, points: [string, string, string][]): Row[] =>
  points.map(([FROM_POINT, region, state], index) => ({
    AWY_LOCATION: location,
    AWY_ID: id,
    POINT_SEQ: (index + 1) * 10,
    FROM_POINT,
    ICAO_REGION_CODE: region,
    STATE_CODE: state,
  }))

/** The bundle's tables, fresh each call so a test can change its own copy. */
export function madeUpTables(): Tables {
  return {
    // The high ring is a square; the low ring reaches a degree further east. ZXX's is elsewhere.
    'ARB_SEG.csv': [
      ...ring('HIGH', [
        [10, 20],
        [12, 20],
        [12, 22],
        [10, 22],
      ]),
      ...ring('LOW', [
        [10, 20],
        [12, 20],
        [12, 23],
        [10, 23],
      ]),
      { ...ring('HIGH', [[50, 60]])[0], LOCATION_ID: 'ZXX' },
    ],
    'FIX_BASE.csv': [
      fix('WXFFA', 'X1', 'XA', 11, 21),
      fix('WXFFB', 'X1', 'XA', 11, 22.5),
      fix('WXFFC', 'X1', 'XA', 12 + degreesNorth(59), 21),
      fix('WXFFD', 'X1', 'XA', 12 + degreesNorth(61), 21),
      fix('WXFFE', 'X2', 'XB', 30, 40),
      fix('ZZTTT', 'X2', 'XB', 31, 41),
      fix('WXFFA', 'X2', 'XB', 40, 50),
      fix('WXFFZ', 'X2', 'XB', '', 51),
      fix('WXNOR', '', 'XB', 11, 21),
    ],
    'NAV_BASE.csv': [
      navaid('WXV', 'VORTAC', 'XA', 'WEXVILLE', 10.5, 20.5),
      navaid('WXN', 'NDB/DME', 'XB', 'WEXNORTH', 11.5, 21.5),
      navaid('WXT', 'TACAN', 'XA', 'WEXTOWN', 10.2, 20.2),
      navaid('WXO', 'VOT', 'XA', 'WEXOVER', 11, 21),
      navaid('WXM', 'FAN MARKER', 'XA', 'WEXMARK', 11, 21),
      navaid('WXS', 'VOR/DME', 'XA', 'WEXSHUT', 11, 21, 'SHUTDOWN'),
      navaid('WXQ', 'VOR', 'XC', 'WEXQUAY', 11, 21),
      navaid('WXV', 'NDB', 'XA', 'WEXVILLE TWO', 11.2, 21.2),
      navaid('WXR', 'VOR/DME', 'XA', 'WEXRIDGE WEST', -30, -40),
      navaid('WXR', 'VOR/DME', 'XB', 'WEXRIDGE', 30.5, 40.5),
    ],
    'APT_BASE.csv': [
      facility('XAA', 'KXAA', 'A', 'PU', 11, 21),
      facility('XB1', '', 'H', 'PR', 11.1, 21.1),
    ],
    'AWY_SEG_ALT.csv': [
      ...airwayPoints('WX901', 'C', [
        ['WXFFA', 'X1', 'XA'],
        ['WXV', '', 'XA'],
        ['U.S. CANADIAN BORDER-1', '', ''],
        ['U.S.CANADIAN BORDER-2', '', ''],
        ['ZZFAR', 'X2', 'XB'],
      ]).reverse(),
      ...airwayPoints('WX901', 'H', [['HHHHH', 'X9', 'XH']]),
      ...airwayPoints('WX902', 'C', [
        ['ZZFAR', 'X2', 'XB'],
        ['ZZFAS', 'X2', 'XB'],
      ]),
      ...airwayPoints('WX903', 'C', [
        ['WXFFA', 'X2', 'XB'],
        ['ZZFAS', 'X2', 'XB'],
      ]),
    ],
    'DP_BASE.csv': [
      procedure('WXDEP1.WXFFB', 'Y', 'XAA XB1'),
      procedure('WXONE2.WXFFA', 'N', 'XAA'),
      procedure('WXVEC3.WXV', 'N', 'XAA XB1'),
      { ...procedure('WXOBS1.WXV', 'N', 'XAA'), GRAPHICAL_DP_TYPE: 'OBSTACLE' },
      { ...procedure('ZZOTH4.ZZFAR', 'Y', 'QQQ'), ARTCC: 'ZXX' },
    ],
    'DP_RTE.csv': [
      ...route('WXDEP1.WXFFB', 'BODY', 'WXFFC-WXFFB', '', [
        ['WXFFC', 'X1'],
        ['WXFFA', 'X1'],
        ['WXFFB', 'X1'],
      ]),
      ...route('WXDEP1.WXFFB', 'BODY', 'WXFFE-WXFFB', '', [
        ['WXFFE', 'X2'],
        ['WXN', ''],
        ['WXFFA', 'X1'],
        ['WXFFB', 'X1'],
      ]),
      ...route('WXDEP1.WXFFB', 'TRANSITION', 'WEXRIDGE TRANSITION', 'WXDEP1.WXR', [
        ['WXFFB', 'X1'],
        ['WXR', ''],
      ]),
      ...route('WXDEP1.WXFFB', 'TRANSITION', 'WEXTOWN TRANSITION', 'WXDEP1.WXT', [
        ['WXFFB', 'X1'],
        ['WXT', ''],
      ]),
      ...route('WXONE2.WXFFA', 'BODY', 'WXFFC-WXFFA', '', [
        ['WXFFC', 'X1'],
        ['WXFFA', 'X1'],
      ]),
      ...route('ZZOTH4.ZZFAR', 'BODY', 'ZZFAS-ZZFAR', '', [
        ['ZZFAS', 'X2'],
        ['ZZFAR', 'X2'],
      ]),
    ],
    'DP_APT.csv': [
      served('WXDEP1.WXFFB', 'WXFFC-WXFFB', 'XAA', '09'),
      served('WXDEP1.WXFFB', 'WXFFE-WXFFB', 'XAA', '27L'),
      served('WXDEP1.WXFFB', 'WXFFC-WXFFB', 'XB1', 'ALL'),
      served('WXONE2.WXFFA', 'WXFFC-WXFFA', 'XAA', '09'),
      served('ZZOTH4.ZZFAR', 'ZZFAS-ZZFAR', 'QQQ', 'ALL'),
    ],
    'STAR_BASE.csv': [
      arrival('ZZARR.WXARR2', 'Y', 'XAA XB1'),
      arrival('ZZBBB.WXARS1', 'N', 'QQQ'),
      arrival('ZZCCC.WXARR2', 'N', 'XAA'),
    ],
    'STAR_RTE.csv': [
      // Two bodies that share their first two points, then part.
      ...arrivalRoute('ZZARR.WXARR2', 'BODY', 'WXFFA-WXFFE', '', [
        ['WXFFA', 'X1'],
        ['WXFFB', 'X1'],
        ['WXFFE', 'X2'],
      ]),
      ...arrivalRoute('ZZARR.WXARR2', 'BODY', 'WXFFA-WXFFC', '', [
        ['WXFFA', 'X1'],
        ['WXFFB', 'X1'],
        ['WXFFC', 'X1'],
      ]),
      // QXENA and QXMID are no fix of the bundle; the rows are out of order.
      ...arrivalRoute('ZZARR.WXARR2', 'TRANSITION', 'QXENA TRANSITION', 'QXENA.WXARR2', [
        ['QXENA', 'X7'],
        ['QXMID', 'X7'],
        ['WXFFA', 'X1'],
      ]).reverse(),
      ...arrivalRoute('ZZARR.WXARR2', 'TRANSITION', 'WEXRIDGE TRANSITION', 'WXR.WXARR2', [
        ['WXR', ''],
        ['WXFFA', 'X1'],
      ]),
      ...arrivalRoute('ZZBBB.WXARS1', 'BODY', 'WXFFC-WXFFD', '', [
        ['WXFFC', 'X1'],
        ['WXFFD', 'X1'],
      ]),
      // The second arrival of one id: not kept, nor are its routes.
      ...arrivalRoute('ZZCCC.WXARR2', 'BODY', 'QXNOT-WXFFA', '', [
        ['QXNOT', 'X9'],
        ['WXFFA', 'X1'],
      ]),
      ...arrivalRoute('ZZCCC.WXARR2', 'TRANSITION', 'QXNOT TRANSITION', 'QXNOT.WXARR2', [
        ['QXNOT', 'X9'],
      ]),
    ],
    'CDR.csv': [
      cdr('XAAXBBN1', 'KXAA', 'KXBB', 'WXFFA', 'ZID', 'Y', 2),
      cdr('XAAXCCN2', 'KXAA', 'KXCC', 'WXFFB', 'ZID', 'N', 1),
      cdr('XDDXBBN8', 'KXDD', 'KXBB', 'ZZFAR', 'ZXX', 'N', 1),
    ],
  }
}

function cdr(
  code: string,
  origin: string,
  destination: string,
  departureFix: string,
  center: string,
  coordination: string,
  navEquipment: number,
): Row {
  return {
    RCode: code,
    Orig: origin,
    Dest: destination,
    DepFix: departureFix,
    'Route String': `${origin} ${departureFix} ${destination}`,
    DCNTR: center,
    ACNTR: 'ZXB',
    TCNTRs: `${center} ZXB`,
    CoordReq: coordination,
    Play: '',
    NavEqp: navEquipment,
    Length: 300,
  }
}

function procedure(code: string, rnav: string, airports: string): Row {
  return {
    DP_NAME: code.split('.')[0],
    ARTCC: 'ZID',
    RNAV_FLAG: rnav,
    DP_COMPUTER_CODE: code,
    GRAPHICAL_DP_TYPE: 'SID',
    SERVED_ARPT: airports,
  }
}

function served(code: string, body: string, airport: string, runway: string): Row {
  return { DP_COMPUTER_CODE: code, BODY_NAME: body, ARPT_ID: airport, RWY_END_ID: runway }
}

function arrival(code: string, rnav: string, airports: string): Row {
  return {
    ARRIVAL_NAME: code.split('.')[1],
    RNAV_FLAG: rnav,
    STAR_COMPUTER_CODE: code,
    SERVED_ARPT: airports,
  }
}

/** A table as the FAA writes one: a header of quoted names, text quoted, numbers bare. */
export function csvOf(file: FileName, rows: readonly Row[], without: string[] = []): string {
  const columns = COLUMNS[file].filter((column) => !without.includes(column))
  const quoted = (value: string | number | undefined) =>
    typeof value === 'number' ? String(value) : `"${(value ?? '').replaceAll('"', '""')}"`
  return [
    columns.map(quoted).join(','),
    ...rows.map((row) =>
      columns.map((column) => quoted(column === 'EFF_DATE' ? EFF_DATE : row[column])).join(','),
    ),
    '',
  ].join('\r\n')
}

/** A zip of these entries, each deflated unless its name is among `stored`. */
export function zipOf(
  entries: Record<string, string | Uint8Array>,
  stored: readonly string[] = [],
): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content)
    const deflate = !stored.includes(name)
    const packed = deflate ? deflateRawSync(data) : data
    const nameBytes = Buffer.from(name)
    // What the local header and the directory entry share, from the version needed on.
    const shared = Buffer.alloc(26)
    shared.writeUInt16LE(20, 0)
    shared.writeUInt16LE(deflate ? 8 : 0, 4)
    shared.writeUInt32LE(crc32(data), 10)
    shared.writeUInt32LE(packed.length, 14)
    shared.writeUInt32LE(data.length, 18)
    shared.writeUInt16LE(nameBytes.length, 22)

    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), shared, nameBytes, packed])
    const entry = Buffer.alloc(46)
    entry.write('PK\x01\x02', 'latin1')
    entry.writeUInt16LE(20, 4)
    shared.copy(entry, 6)
    entry.writeUInt32LE(offset, 42)
    locals.push(local)
    directory.push(entry, nameBytes)
    offset += local.length
  }
  const directoryBytes = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, directoryBytes, end]))
}

/**
 * The bundle as the FAA zips it: the CSVs at the top level, beside a PDF and a nested zip that are
 * not read. `without` leaves files out by name; one CSV is stored, not deflated.
 */
export function bundleOf(
  tables: Tables,
  without: readonly FileName[] = [],
): Uint8Array<ArrayBuffer> {
  const entries: Record<string, string | Uint8Array> = { 'CSV_README.pdf': '%PDF-1.4 made up' }
  for (const file of FILE_NAMES) {
    if (!without.includes(file)) entries[file] = csvOf(file, tables[file])
  }
  entries['01_Jan_2027_CSV-14_Jan_2027_CSV.zip'] = zipOf({ 'FIX_BASE.csv': 'not this one' })
  return zipOf(entries, ['STAR_BASE.csv'])
}

/** The made-up bundle with one procedure's computer code changed wherever it appears. */
export function withProcedureRenamed(tables: Tables, from: string, to: string): Tables {
  const swap = (value: string | number) =>
    typeof value === 'string' && value.startsWith(`${from}.`)
      ? `${to}${value.slice(from.length)}`
      : value
  for (const file of ['DP_BASE.csv', 'DP_RTE.csv', 'DP_APT.csv'] as const) {
    tables[file] = tables[file].map((row) => ({
      ...row,
      DP_COMPUTER_CODE: swap(row.DP_COMPUTER_CODE),
      ...('TRANSITION_COMPUTER_CODE' in row && {
        TRANSITION_COMPUTER_CODE: swap(row.TRANSITION_COMPUTER_CODE),
      }),
    }))
  }
  return tables
}
