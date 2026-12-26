import config from '@payload-config'
import { handleEndpoints, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { expectPublicHeaders, readPublic } from './helpers'

let payload: Payload
let kxaa: string
let kxbb: string
let faaOnly: string
let jets: string
let props: string

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  kxaa = (await payload.create({ collection: 'airports', data: { icao: 'KXAA', faa: 'XAA' } })).id
  kxbb = (await payload.create({ collection: 'airports', data: { icao: 'KXBB' } })).id
  faaOnly = (await payload.create({ collection: 'airports', data: { faa: '1X1' } })).id
  jets = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XJET' } })).id
  props = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XPRP' } })).id
})

const read = (query = '') => readPublic(payload, `/public/v1/adrs${query}`)

const make = (adrId: string, extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'adrs',
    data: {
      adrId,
      airports: [kxaa],
      lowerAltitude: 0,
      upperAltitude: 99900,
      order: 10,
      routeString: '.QQAAA..',
      ...extra,
    } as never,
  })

const ids = (body: { adrs: { id: string }[] }) => body.adrs.map((adr) => adr.id)

const line = {
  lineId: 'TSTLINE1',
  transitionFix: 'QQAAA',
  region: 'K9',
  distance: 85,
  lowerAltitude: 1000,
  upperAltitude: 23000,
  airports: ['KXAA', '1X1'],
  aircraftClasses: ['XJET'],
  applicability: 'direct-or-adapted',
  prefersLine: true,
  routeListKind: 'prohibited',
  routeList: [
    { type: 'AIRWAY', routeId: 'J999' },
    { type: 'DP', routeId: 'QQDEP1' },
  ],
  points: [
    { latitude: 10.123456, longitude: -20.654321 },
    { latitude: 11.5, longitude: -21.25 },
  ],
}

/** Every field, those that aren't served among them. */
const makeFull = () =>
  make('TST-ADR-FULL', {
    airports: [kxaa, faaOnly],
    lowerAltitude: 500,
    upperAltitude: 23000,
    order: 5,
    autoRouteLimit: 90,
    aircraftClasses: [jets, props],
    navRequirements: [{ criteria: 'rnav-departure', priority: 1 }, { criteria: 'point-to-point' }],
    routeString: '.QQDEP1.QQAAA..',
    clearanceText: 'Made-up clearance text',
    procedure: 'QQDEP1',
    contentCriteria: ['..QQAAA..QQBBB..', '..QQCCC..'],
    protectedAreaOverwrite: 'QQOVERWRITE',
    faaComment: 'Made-up comment',
    transitionFixes: [
      { fix: 'QQAAA', region: 'K9', kind: 'explicit', index: 2 },
      { fix: 'QQBBB', region: 'K9', kind: 'implicit', procedure: 'QQDEP1' },
      { fix: 'QQCCC', region: 'K9', kind: 'append' },
    ],
    crossingLines: [
      line,
      {
        ...line,
        lineId: 'TSTLINE2',
        airports: ['KXBB'],
        aircraftClasses: [],
        applicability: 'direct',
        prefersLine: false,
        routeListKind: 'required',
        routeList: [{ type: 'AIRWAY', routeId: 'J998' }],
      },
      {
        ...line,
        lineId: 'TSTLINE3',
        applicability: 'adapted',
        routeListKind: null,
        routeList: [],
      },
    ],
  })

const makeSilent = () =>
  make('TST-ADR-SILENT', {
    order: 20,
    routeString: null,
    silentRouteString: '.QQAAA..',
    transitionFixes: [{ fix: 'QQAAA', region: 'K9', kind: 'explicit' }],
  })

const points = [
  { latitude: 10.123456, longitude: -20.654321 },
  { latitude: 11.5, longitude: -21.25 },
]
const served = {
  transitionFix: 'QQAAA',
  distance: 85,
  lowerAltitude: 1000,
  upperAltitude: 23000,
  points,
}

const full = {
  id: 'TST-ADR-FULL',
  airports: ['KXAA', '1X1'],
  lowerAltitude: 500,
  upperAltitude: 23000,
  aircraftClasses: ['XJET', 'XPRP'],
  navRequirements: [
    { criteria: 'rnav-departure', priority: 1 },
    { criteria: 'point-to-point', priority: null },
  ],
  order: 5,
  autoRouteLimit: 90,
  routeString: '.QQDEP1.QQAAA..',
  silentRouteString: null,
  clearanceText: 'Made-up clearance text',
  procedure: 'QQDEP1',
  contentCriteria: ['..QQAAA..QQBBB..', '..QQCCC..'],
  transitionFixes: [
    { fix: 'QQAAA', kind: 'explicit', index: 2, procedure: null },
    { fix: 'QQBBB', kind: 'implicit', index: null, procedure: 'QQDEP1' },
    { fix: 'QQCCC', kind: 'append', index: null, procedure: null },
  ],
  crossingLines: [
    {
      ...served,
      id: 'TSTLINE1',
      airports: ['KXAA', '1X1'],
      aircraftClasses: ['XJET'],
      applicability: 'direct-or-adapted',
      prefersLine: true,
      routeList: {
        kind: 'prohibited',
        routes: [
          { type: 'AIRWAY', id: 'J999' },
          { type: 'DP', id: 'QQDEP1' },
        ],
      },
    },
    {
      ...served,
      id: 'TSTLINE2',
      airports: ['KXBB'],
      aircraftClasses: [],
      applicability: 'direct',
      prefersLine: false,
      routeList: { kind: 'required', routes: [{ type: 'AIRWAY', id: 'J998' }] },
    },
    {
      ...served,
      id: 'TSTLINE3',
      airports: ['KXAA', '1X1'],
      aircraftClasses: ['XJET'],
      applicability: 'adapted',
      prefersLine: true,
      routeList: null,
    },
  ],
}

const silent = {
  id: 'TST-ADR-SILENT',
  airports: ['KXAA'],
  lowerAltitude: 0,
  upperAltitude: 99900,
  aircraftClasses: [],
  navRequirements: [],
  order: 20,
  autoRouteLimit: null,
  routeString: null,
  silentRouteString: '.QQAAA..',
  clearanceText: null,
  procedure: null,
  contentCriteria: [],
  transitionFixes: [{ fix: 'QQAAA', kind: 'explicit', index: null, procedure: null }],
  crossingLines: [],
}

describe('GET /api/public/v1/adrs', () => {
  it('serves no ADRs and a null release before any upload', async () => {
    const { status, body } = await read()

    expect(status).toBe(200)
    expect(body).toEqual({ release: { version: null, date: null }, adrs: [] })
  })

  it('serves a record with every field, and a silent one, in exactly the public shape', async () => {
    await makeSilent()
    await makeFull()

    const { status, headers, body } = await read()

    expect(status).toBe(200)
    expectPublicHeaders(headers, 300)
    expect(body).toStrictEqual({ release: { version: null, date: null }, adrs: [full, silent] })
  })

  it('leaves out the fields that are not served, and every Payload id', async () => {
    const record = await makeFull()

    const { body } = await read()

    const text = JSON.stringify(body)
    for (const name of ['faaComment', 'protectedAreaOverwrite', 'region', 'adrId', 'routeId'])
      expect(text).not.toContain(`"${name}"`)
    for (const value of ['Made-up comment', 'QQOVERWRITE', 'K9', 'createdAt', 'updatedAt'])
      expect(text).not.toContain(value)
    const rows = [
      ...(record.navRequirements ?? []),
      ...(record.transitionFixes ?? []),
      ...(record.crossingLines ?? []),
      ...(record.crossingLines ?? []).flatMap((each) => [
        ...(each.routeList ?? []),
        ...(each.points ?? []),
      ]),
    ]
    const payloadIds = [record.id, kxaa, faaOnly, jets, props, ...rows.map((row) => row.id)]
    // 2 requirements, 3 fixes, 3 lines, 3 listed routes and 6 points, with the 5 records.
    expect(payloadIds.filter(Boolean)).toHaveLength(22)
    for (const id of payloadIds) expect(text).not.toContain(String(id))
  })

  it('sorts by order then id, serving a band no flight can be in', async () => {
    await make('TST-ADR-C', { order: 2 })
    await make('TST-ADR-B', { order: 10 })
    await make('TST-ADR-D', { order: 1, lowerAltitude: 0, upperAltitude: 0 })
    await make('TST-ADR-A', { order: 10 })

    expect(ids((await read()).body)).toEqual(['TST-ADR-D', 'TST-ADR-C', 'TST-ADR-A', 'TST-ADR-B'])
  })

  it('serves release as the ADR file version and date, and nothing else of the Global', async () => {
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: {
        adr: {
          releaseVersion: 'EX-ADR',
          releaseDate: '2026-03-12',
          uploadedAt: new Date().toISOString(),
        },
        adar: { releaseVersion: 'EX-ADAR', releaseDate: '2026-01-01' },
      },
    })

    const { body } = await read()

    expect(body).toStrictEqual({ release: { version: 'EX-ADR', date: '2026-03-12' }, adrs: [] })
  })

  it('gives a POST a 404', async () => {
    const response = await handleEndpoints({
      config,
      request: new Request('http://localhost:3000/api/public/v1/adrs', { method: 'POST' }),
    })
    expect(response.status).toBe(404)
  })

  describe('departure', () => {
    beforeEach(async () => {
      await make('TST-ADR-A', { airports: [kxaa] })
      await make('TST-ADR-B', { airports: [kxbb] })
      await make('TST-ADR-F', { airports: [faaOnly, kxbb] })
    })

    it('keeps the ADRs that include the airport, by its ICAO identifier', async () => {
      expect(ids((await read('?departure=KXAA')).body)).toEqual(['TST-ADR-A'])
      expect(ids((await read('?departure=KXBB')).body)).toEqual(['TST-ADR-B', 'TST-ADR-F'])
    })

    it('matches an FAA identifier, of an airport with or without an ICAO one', async () => {
      expect(ids((await read('?departure=XAA')).body)).toEqual(['TST-ADR-A'])
      expect(ids((await read('?departure=1X1')).body)).toEqual(['TST-ADR-F'])
    })

    it('takes lower case', async () => {
      expect(ids((await read('?departure=kxaa')).body)).toEqual(['TST-ADR-A'])
      expect(ids((await read('?departure=1x1')).body)).toEqual(['TST-ADR-F'])
    })

    it('gives an empty list, with the release, for a code no airport has', async () => {
      await payload.updateGlobal({
        slug: 'adaptation-data',
        data: { adr: { releaseVersion: 'EX-ADR', releaseDate: '2026-03-12' } },
      })

      const { status, body } = await read('?departure=ZZZZ')

      expect(status).toBe(200)
      expect(body).toStrictEqual({ release: { version: 'EX-ADR', date: '2026-03-12' }, adrs: [] })
    })

    it('gives every ADR without it', async () => {
      expect(ids((await read()).body)).toEqual(['TST-ADR-A', 'TST-ADR-B', 'TST-ADR-F'])
    })
  })
})
