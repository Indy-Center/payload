import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'
import { adarFile, adrFile, makeEditor, readV2, upload, type AdrInFile } from './v2-files'

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await makeEditor(payload)
})

const load = (site: string, records: Record<string, AdrInFile>, header = {}) =>
  upload(payload, editor, { 'ADR.xml': adrFile(site, records, header) })
const read = () => readV2(payload, 'adrs')

type Served = { artcc: string; id: string; [field: string]: unknown }
/** The one record served under this id. */
const recordOf = async (id: string) => {
  const found = ((await read()).adrs as Served[]).filter((record) => record.id === id)
  expect(found).toHaveLength(1)
  return found[0]
}

describe('GET /routing/v2/adrs', () => {
  it('serves a record’s every field in the files’ terms', async () => {
    await load('ZYY', {
      QYFULL: {
        order: 7,
        lower: 5000,
        upper: 24000,
        limit: 90,
        route: '.QQDEP1.QQAAA..',
        clearance: 'QQ INVENTED TEXT',
        procedure: 'QQDEP1',
        classes: [
          ['ZYY', 'QYIN'],
          ['ZYY', 'QYOUT', 'excluded'],
        ],
        criteria: [
          ['ZYY', 'QY-Mixed Case', 2],
          ['ZID', 'QD-PLAIN'],
        ],
        departureContent: ['..QQAAA..', '..QQCCC..'],
        fixes: [
          { FixName: 'QQAAA', TFixType: 'Explicit', TFixIndex: 2 },
          { FixName: 'QQBBB', TFixType: 'Implicit', TFixIndex: 1, TFixRoute: 'QQDEP1' },
          { FixName: 'QQCCC', TFixType: 'Append' },
        ],
        lines: [
          {
            id: 'QYLINE',
            classes: [
              ['ZYY', 'QYLINEIN'],
              ['ZID', 'QDLINEOUT', 'excluded'],
            ],
            elements: {
              UpperAltitude: 23000,
              LowerAltitude: 12000,
              CrossingLineApplicability: {
                ApplicabilityType: 'Direct_Or_Adapted_Route',
                PriorityInd: 'true',
                RouteList: {
                  RouteListType: 'Prohibited',
                  RouteListEntry: [{ RouteType: 'DP', RouteID: 'QQDEP1' }],
                },
              },
              ADRCrossingLineTransFix: { FixID: 'QQAAA' },
              TransitionLineDistance: 65,
              ADRLineAirportList: { AirportID: ['KCMH', 'KDAY'] },
            },
          },
          { id: 'QYPLAIN' },
        ],
      },
    })

    const points = [
      { latitude: 10, longitude: -20.5 },
      { latitude: 11.25, longitude: -20.5 },
    ]
    expect((await read()).adrs).toEqual([
      {
        artcc: 'ZYY',
        id: 'QYFULL',
        airports: ['KCMH'],
        lowerAltitude: 5000,
        upperAltitude: 24000,
        order: 7,
        autoRouteLimit: 90,
        routeString: '.QQDEP1.QQAAA..',
        silentRouteString: null,
        clearanceSupportAlphas: 'QQ INVENTED TEXT',
        procedure: 'QQDEP1',
        classCriteria: [
          { facility: 'ZYY', id: 'QYIN', isExcluded: false },
          { facility: 'ZYY', id: 'QYOUT', isExcluded: true },
        ],
        ierrCriteria: [
          { facility: 'ZYY', id: 'QY-Mixed Case', routePriority: 2 },
          { facility: 'ZID', id: 'QD-PLAIN', routePriority: null },
        ],
        contentCriteria: ['..QQAAA..', '..QQCCC..'],
        transitionFixes: [
          { fix: 'QQAAA', kind: 'explicit', index: 2, procedure: null },
          { fix: 'QQBBB', kind: 'implicit', index: 1, procedure: 'QQDEP1' },
          { fix: 'QQCCC', kind: 'append', index: null, procedure: null },
        ],
        crossingLines: [
          {
            id: 'QYLINE',
            transitionFix: 'QQAAA',
            distance: 65,
            lowerAltitude: 12000,
            upperAltitude: 23000,
            airports: ['KCMH', 'KDAY'],
            classCriteria: [
              { facility: 'ZYY', id: 'QYLINEIN', isExcluded: false },
              { facility: 'ZID', id: 'QDLINEOUT', isExcluded: true },
            ],
            applicability: 'direct-or-adapted',
            prefersLine: true,
            routeList: { kind: 'prohibited', routes: [{ type: 'DP', id: 'QQDEP1' }] },
            points,
          },
          {
            id: 'QYPLAIN',
            transitionFix: '',
            distance: 50,
            lowerAltitude: 0,
            upperAltitude: 99900,
            airports: [],
            classCriteria: [],
            applicability: 'direct',
            prefersLine: false,
            routeList: null,
            points,
          },
        ],
      },
    ])
  })

  it('serves both centers’ records by order, id and center, and a release for each', async () => {
    expect(await read()).toEqual({ releases: [], adrs: [] })

    await load('ZYY', { QYLAST: { order: 3 }, QQBOTH: { order: 2 }, QYFIRST: { order: 1 } })
    await load('ZID', { QQBOTH: { order: 2 } }, { version: 'q1q1', date: '01-15-2027' })
    // Another file's release is not this one's.
    await upload(payload, editor, {
      'ADAR.xml': adarFile('ZID', { QDROUTE: {} }, { version: 'q9q9', date: '03-12-2027' }),
    })

    const { releases, adrs } = await read()
    expect(releases).toEqual([
      { artcc: 'ZID', version: 'q1q1', date: '2027-01-15' },
      { artcc: 'ZYY', version: null, date: null },
    ])
    expect(adrs.map(({ artcc, id }: Served) => `${artcc} ${id}`)).toEqual([
      'ZYY QYFIRST',
      'ZID QQBOTH',
      'ZYY QQBOTH',
      'ZYY QYLAST',
    ])
  })

  it('serves a silent record, its clearance text what v1 serves as clearanceText', async () => {
    await load('ZID', { QDTEXT: { silent: '..QQSIL..', clearance: 'QQ INVENTED TEXT' } })

    const served = await recordOf('QDTEXT')
    expect(served).toMatchObject({
      routeString: null,
      silentRouteString: '..QQSIL..',
      clearanceSupportAlphas: 'QQ INVENTED TEXT',
    })
    const v1 = (await readRouting(payload, '/routing/v1/adrs')).body
    expect(v1.adrs[0].clearanceText).toBe(served.clearanceSupportAlphas)
  })

  it('serves one that excludes a class or names what no file defines, and NATALL as none', async () => {
    await load('ZID', {
      QDANYBUT: {
        classes: [
          ['NAT', 'NATALL'],
          ['ZYY', 'QYOUT', 'excluded'],
        ],
        criteria: [['ZYY', 'QY-NOWHERE']],
        lines: [{ id: 'QDLINE', classes: [['NAT', 'NATALL']] }],
      },
    })
    // v1's shape can't carry it.
    expect((await readRouting(payload, '/routing/v1/adrs')).body.adrs).toEqual([])

    const served = await recordOf('QDANYBUT')
    expect(served).toMatchObject({
      classCriteria: [{ facility: 'ZYY', id: 'QYOUT', isExcluded: true }],
      ierrCriteria: [{ facility: 'ZYY', id: 'QY-NOWHERE', routePriority: null }],
    })
    expect((served.crossingLines as Served[])[0].classCriteria).toEqual([])
  })

  it('serves a null facility for a line’s class stored before lines had one', async () => {
    await load('ZID', { QDOLD: { lines: [{ id: 'QDLINE', classes: [['ZID', 'QDOLDCLASS']] }] } })
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query('update adrs_crossing_lines_class_criteria set facility = null')

    const { crossingLines } = await recordOf('QDOLD')
    expect((crossingLines as Served[])[0].classCriteria).toEqual([
      { facility: null, id: 'QDOLDCLASS', isExcluded: false },
    ])
  })

  it('narrows nothing by departure', async () => {
    await load('ZID', { QDONE: {} })
    expect((await readV2(payload, 'adrs?departure=KDAY')).adrs).toHaveLength(1)
  })
})
