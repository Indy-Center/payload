import { describe, expect, it } from 'vitest'
import { AREA_MARGIN_NMI } from '@/routing/adaptation/area'
import { NOT_CDR_FILE_MESSAGE } from '@/routing/adaptation/cdrs'
import { readNasr } from '@/routing/adaptation/nasr'
import {
  arrivalRoute,
  bundleOf,
  csvOf,
  CYCLE,
  FILE_NAMES,
  madeUpTables,
  zipOf,
  type FileName,
  type Tables,
} from './nasr-bundle'

/** The NASR bundle's reader on a made-up bundle: what it keeps of each table, and what it refuses. */

const read = (tables: Tables = madeUpTables()) => readNasr(bundleOf(tables))

/** The kept fixes as "id region", in the order kept. */
const fixNames = (file: ReturnType<typeof readNasr>) =>
  file.fixes.kept.map(({ fixId, region }) => `${fixId} ${region}`)

const fixOf = (file: ReturnType<typeof readNasr>, name: string) =>
  file.fixes.kept.find(({ fixId, region }) => `${fixId} ${region}` === name)

describe('the bundle', () => {
  it('gives the cycle of its first fix row as the release date, with no version', () => {
    expect(read().release).toEqual({ version: null, date: CYCLE })
  })

  it('is read whether an entry is stored or deflated, and whatever else the zip holds', () => {
    const tables = madeUpTables()
    const entries = Object.fromEntries(FILE_NAMES.map((file) => [file, csvOf(file, tables[file])]))
    const stored = readNasr(zipOf(entries, FILE_NAMES))
    expect(stored).toEqual(read())
  })
})

describe('the fixes kept', () => {
  it('are marked in the area inside either ring or within the margin of one', () => {
    expect(AREA_MARGIN_NMI).toBe(60)
    const file = read()

    // In the high ring, in the low ring only, and 59 nmi north of both; 61 nmi north is outside.
    expect(fixOf(file, 'WXFFA X1')).toEqual({
      fixId: 'WXFFA',
      region: 'X1',
      kind: 'WAYPOINT',
      name: 'WXFFA',
      latitude: 11,
      longitude: 21,
      inArea: true,
    })
    expect(fixOf(file, 'WXFFB X1')).toMatchObject({ inArea: true })
    expect(fixOf(file, 'WXFFC X1')).toMatchObject({ inArea: true, latitude: 12.982678 })
    expect(fixOf(file, 'WXFFD X1')).toMatchObject({ inArea: false })
  })

  it('include a navaid, with its kind and the region of its state', () => {
    const file = read()

    expect(fixOf(file, 'WXV X1')).toEqual({
      fixId: 'WXV',
      region: 'X1',
      kind: 'VOR',
      name: 'WEXVILLE',
      latitude: 10.5,
      longitude: 20.5,
      inArea: true,
    })
    expect(fixOf(file, 'WXN X2')).toMatchObject({ kind: 'NDB', name: 'WEXNORTH' })
    expect(fixOf(file, 'WXT X1')).toMatchObject({ kind: 'TACAN' })
  })

  it('leave out a VOT, a fan marker, a navaid shut down and one whose state has no fix', () => {
    const ids = read().fixes.kept.map(({ fixId }) => fixId)

    for (const id of ['WXO', 'WXM', 'WXS', 'WXQ']) expect(ids).not.toContain(id)
  })

  it('hold the first of two with one id and region', () => {
    const file = read()

    expect(file.fixes.kept.filter(({ fixId }) => fixId === 'WXV')).toHaveLength(1)
    expect(fixOf(file, 'WXV X1')).toMatchObject({ kind: 'VOR', name: 'WEXVILLE' })
  })

  it('include those far outside the area, namesakes of one inside it too', () => {
    const file = read()

    // No procedure names ZZTTT, and WXFFA is in the area in X1.
    expect(fixOf(file, 'ZZTTT X2')).toMatchObject({ inArea: false, latitude: 31, longitude: 41 })
    expect(fixOf(file, 'WXFFA X2')).toMatchObject({ inArea: false, latitude: 40, longitude: 50 })
    expect(fixOf(file, 'WXR X1')).toMatchObject({ inArea: false, kind: 'VOR' })
    expect(fixOf(file, 'WXR X2')).toMatchObject({ inArea: false, kind: 'VOR' })
  })

  it('leave out one with no position, and hold a later row of its id and region that has one', () => {
    // WXFFZ has no latitude.
    expect(fixNames(read())).not.toContain('WXFFZ X2')

    const tables = madeUpTables()
    const blank = tables['FIX_BASE.csv'].find((row) => row.FIX_ID === 'WXFFZ')!
    tables['FIX_BASE.csv'].push({ ...blank, LAT_DECIMAL: 50 })
    tables['NAV_BASE.csv'].find((row) => row.NAV_ID === 'WXT')!.LONG_DECIMAL = ''
    const file = read(tables)
    expect(fixOf(file, 'WXFFZ X2')).toMatchObject({ latitude: 50, longitude: 51 })
    expect(fixNames(file)).not.toContain('WXT X1')
    expect(file.faults).toEqual([])
  })

  it('are counted against every fix and navaid row', () => {
    const { kept, skipped } = read().fixes

    expect(fixNames(read()).sort()).toEqual([
      'WXFFA X1',
      'WXFFA X2',
      'WXFFB X1',
      'WXFFC X1',
      'WXFFD X1',
      'WXFFE X2',
      'WXN X2',
      'WXR X1',
      'WXR X2',
      'WXT X1',
      'WXV X1',
      'ZZTTT X2',
    ])
    expect(kept).toHaveLength(12)
    expect(skipped).toBe(7)
  })

  it('give a fault for each kept fix whose position is not a number', () => {
    expect(read().faults).toEqual([])

    const tables = madeUpTables()
    tables['FIX_BASE.csv'].find((row) => row.FIX_ID === 'WXFFE')!.LONG_DECIMAL = 'east'
    expect(read(tables).faults).toEqual(["Fix WXFFE has a position the CMS can't read."])
  })
})

describe('the airways kept', () => {
  it('are every one of the contiguous US, whole, without the border rows', () => {
    const { kept, skipped } = read().airways

    // The rows are out of order in the file; the navaid has its state's region; no fix of WX902 or
    // WX903 is in the area; Hawaii's WX901 is not kept.
    expect(kept).toEqual([
      {
        airwayId: 'WX901',
        fixes: [
          { fixId: 'WXFFA', region: 'X1' },
          { fixId: 'WXV', region: 'X1' },
          { fixId: 'ZZFAR', region: 'X2' },
        ],
      },
      {
        airwayId: 'WX902',
        fixes: [
          { fixId: 'ZZFAR', region: 'X2' },
          { fixId: 'ZZFAS', region: 'X2' },
        ],
      },
      {
        airwayId: 'WX903',
        fixes: [
          { fixId: 'WXFFA', region: 'X2' },
          { fixId: 'ZZFAS', region: 'X2' },
        ],
      },
    ])
    expect(skipped).toBe(1)
  })
})

describe('the departure procedures kept', () => {
  const procedure = (id: string) => read().procedures.kept.find((each) => each.procedureId === id)

  it('are ZID’s SIDs, an obstacle departure and another center’s skipped', () => {
    const { kept, skipped } = read().procedures

    expect(kept.map(({ procedureId }) => procedureId)).toEqual(['WXDEP1', 'WXONE2', 'WXVEC3'])
    expect(skipped).toBe(2)
  })

  it('split bodies that share a tail into a common route and runway transitions', () => {
    expect(procedure('WXDEP1')).toEqual({
      procedureId: 'WXDEP1',
      rnav: true,
      commonRoute: [
        { fixId: 'WXFFA', region: 'X1' },
        { fixId: 'WXFFB', region: 'X1' },
      ],
      airports: [
        {
          // The ICAO code where NASR has one.
          airport: 'KXAA',
          runwayTransitions: [
            {
              transitionId: 'RW09',
              fixes: [
                { fixId: 'WXFFC', region: 'X1' },
                { fixId: 'WXFFA', region: 'X1' },
              ],
            },
            {
              transitionId: 'RW27L',
              fixes: [
                { fixId: 'WXFFE', region: 'X2' },
                // No region in the file: the navaid's.
                { fixId: 'WXN', region: 'X2' },
                { fixId: 'WXFFA', region: 'X1' },
              ],
            },
          ],
        },
        // Served from every runway: no runway transitions.
        { airport: 'XB1', runwayTransitions: [] },
      ],
      transitions: [
        {
          transitionId: 'WXR',
          fixes: [
            { fixId: 'WXFFB', region: 'X1' },
            // Of the two navaids of this id, the one nearer the first airport.
            { fixId: 'WXR', region: 'X2' },
          ],
        },
        {
          transitionId: 'WXT',
          fixes: [
            { fixId: 'WXFFB', region: 'X1' },
            { fixId: 'WXT', region: 'X1' },
          ],
        },
      ],
    })
  })

  it('take the whole of a single body as the common route', () => {
    expect(procedure('WXONE2')).toEqual({
      procedureId: 'WXONE2',
      rnav: false,
      commonRoute: [
        { fixId: 'WXFFC', region: 'X1' },
        { fixId: 'WXFFA', region: 'X1' },
      ],
      airports: [
        {
          airport: 'KXAA',
          runwayTransitions: [{ transitionId: 'RW09', fixes: [{ fixId: 'WXFFC', region: 'X1' }] }],
        },
      ],
      transitions: [],
    })
  })

  it('keep a vectored one by name, with the airports it serves and no route', () => {
    expect(procedure('WXVEC3')).toEqual({
      procedureId: 'WXVEC3',
      rnav: false,
      commonRoute: [],
      airports: [
        { airport: 'KXAA', runwayTransitions: [] },
        { airport: 'XB1', runwayTransitions: [] },
      ],
      transitions: [],
    })
  })
})

describe('the arrival procedures kept', () => {
  const arrival = (tables: Tables, id: string) =>
    read(tables).arrivals.kept.find((each) => each.procedureId === id)

  it('are every one in the country, with their transitions and common route', () => {
    // The third row repeats the first's id and is skipped, with its routes.
    expect(read().arrivals).toEqual({
      kept: [
        {
          procedureId: 'WXARR2',
          rnav: true,
          airports: ['XAA', 'XB1'],
          commonRoute: [
            { fixId: 'WXFFA', region: 'X1' },
            { fixId: 'WXFFB', region: 'X1' },
          ],
          transitions: [
            {
              transitionId: 'QXENA',
              fixes: [
                { fixId: 'QXENA', region: 'X7' },
                { fixId: 'QXMID', region: 'X7' },
                { fixId: 'WXFFA', region: 'X1' },
              ],
            },
            {
              transitionId: 'WXR',
              fixes: [
                // No region in the file: the navaid's, the nearer of two to the first airport.
                { fixId: 'WXR', region: 'X2' },
                { fixId: 'WXFFA', region: 'X1' },
              ],
            },
          ],
        },
        {
          procedureId: 'WXARS1',
          rnav: false,
          airports: ['QQQ'],
          // The whole of its one body.
          commonRoute: [
            { fixId: 'WXFFC', region: 'X1' },
            { fixId: 'WXFFD', region: 'X1' },
          ],
          transitions: [],
        },
      ],
      skipped: 1,
    })
  })

  it('have an empty common route where the bodies share nothing', () => {
    const tables = madeUpTables()
    tables['STAR_RTE.csv'].push(
      ...arrivalRoute('ZZBBB.WXARS1', 'BODY', 'WXFFE-WXFFD', '', [
        ['WXFFE', 'X2'],
        ['WXFFD', 'X1'],
      ]),
    )
    expect(arrival(tables, 'WXARS1')!.commonRoute).toEqual([])
  })

  it('tell apart two bodies of one name by their sequence', () => {
    const tables = madeUpTables()
    tables['STAR_RTE.csv'].push(
      ...arrivalRoute(
        'ZZBBB.WXARS1',
        'BODY',
        'WXFFC-WXFFD',
        '',
        [
          ['WXFFC', 'X1'],
          ['WXFFE', 'X2'],
          ['WXFFD', 'X1'],
        ],
        2,
      ),
    )
    expect(arrival(tables, 'WXARS1')!.commonRoute).toEqual([{ fixId: 'WXFFC', region: 'X1' }])
  })

  it('keep one with no route rows, with both lists empty', () => {
    const tables = madeUpTables()
    tables['STAR_RTE.csv'] = tables['STAR_RTE.csv'].filter(
      (row) => row.STAR_COMPUTER_CODE !== 'ZZBBB.WXARS1',
    )
    expect(arrival(tables, 'WXARS1')).toEqual({
      procedureId: 'WXARS1',
      rnav: false,
      airports: ['QQQ'],
      commonRoute: [],
      transitions: [],
    })
  })
})

describe('the CDRs kept', () => {
  it('are those departing ZID, as the CDR file alone gives them', () => {
    const { cdrs, skipped } = read().cdrs

    expect(cdrs).toEqual([
      {
        code: 'XAAXBBN1',
        origin: 'KXAA',
        destination: 'KXBB',
        departureFix: 'WXFFA',
        routeString: 'KXAA WXFFA KXBB',
        departureCenter: 'ZID',
        arrivalCenter: 'ZXB',
        traversedCenters: 'ZID ZXB',
        coordinationRequired: true,
        play: null,
        navEquipment: 2,
      },
      expect.objectContaining({ code: 'XAAXCCN2', coordinationRequired: false, navEquipment: 1 }),
    ])
    expect(skipped).toBe(1)
  })
})

describe('a bundle refused', () => {
  const NOTHING = 'That NASR bundle has nothing for ZID in it. Nothing was changed.'
  const refusal = (bundle: Uint8Array) => {
    try {
      readNasr(bundle)
    } catch (error) {
      return (error as Error).message
    }
    return null
  }

  it('is one that is not a zip', () => {
    const message = 'That is not a NASR CSV bundle: FIX_BASE.csv is missing.'
    expect(refusal(new TextEncoder().encode('<Fix_Records/>'))).toBe(message)
    expect(refusal(new Uint8Array())).toBe(message)
  })

  it.each(FILE_NAMES)('is one without %s', (file) => {
    expect(refusal(bundleOf(madeUpTables(), [file]))).toBe(
      `That is not a NASR CSV bundle: ${file} is missing.`,
    )
  })

  it.each<[FileName, string]>([
    ['FIX_BASE.csv', 'LAT_DECIMAL'],
    ['NAV_BASE.csv', 'NAV_STATUS'],
    ['APT_BASE.csv', 'ICAO_ID'],
    ['APT_BASE.csv', 'SITE_TYPE_CODE'],
    ['APT_BASE.csv', 'FACILITY_USE_CODE'],
    ['ARB_SEG.csv', 'POINT_SEQ'],
    ['AWY_SEG_ALT.csv', 'FROM_POINT'],
    ['DP_BASE.csv', 'GRAPHICAL_DP_TYPE'],
    ['DP_RTE.csv', 'ROUTE_PORTION_TYPE'],
    ['DP_APT.csv', 'RWY_END_ID'],
    ['STAR_BASE.csv', 'SERVED_ARPT'],
    ['STAR_RTE.csv', 'TRANSITION_COMPUTER_CODE'],
  ])('is one whose %s has no %s column', (file, column) => {
    const tables = madeUpTables()
    const entries = Object.fromEntries(
      FILE_NAMES.map((name) => [name, csvOf(name, tables[name], name === file ? [column] : [])]),
    )
    expect(refusal(zipOf(entries))).toBe(
      `That is not a NASR CSV bundle: ${file} has no ${column} column.`,
    )
  })

  it('is one with no boundary for ZID', () => {
    const tables = madeUpTables()
    tables['ARB_SEG.csv'] = tables['ARB_SEG.csv'].filter((row) => row.LOCATION_ID !== 'ZID')
    expect(refusal(bundleOf(tables))).toBe(NOTHING)
  })

  it('is one with no procedure for ZID', () => {
    const tables = madeUpTables()
    tables['DP_BASE.csv'] = tables['DP_BASE.csv'].map((row) => ({ ...row, ARTCC: 'ZXX' }))
    expect(refusal(bundleOf(tables))).toBe(NOTHING)
  })

  it('is one with no CDR departing ZID', () => {
    const tables = madeUpTables()
    tables['CDR.csv'] = tables['CDR.csv'].map((row) => ({ ...row, DCNTR: 'ZXX' }))
    expect(refusal(bundleOf(tables))).toBe(NOTHING)
  })

  it('is one whose CDR.csv has another header, by the CDR file’s own message', () => {
    const tables = madeUpTables()
    const entries = Object.fromEntries(
      FILE_NAMES.map((name) => [
        name,
        csvOf(name, tables[name], name === 'CDR.csv' ? ['DCNTR'] : []),
      ]),
    )
    expect(refusal(zipOf(entries))).toBe(NOT_CDR_FILE_MESSAGE)
  })

  it('is one with no fix that has a position', () => {
    const tables = madeUpTables()
    for (const file of ['FIX_BASE.csv', 'NAV_BASE.csv'] as const) {
      tables[file] = tables[file].map((row) => ({ ...row, LAT_DECIMAL: '' }))
    }
    expect(refusal(bundleOf(tables))).toBe(NOTHING)
  })
})
