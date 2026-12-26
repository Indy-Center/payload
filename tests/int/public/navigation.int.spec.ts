import config from '@payload-config'
import { handleEndpoints, type CollectionSlug, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { expectPublicHeaders, readPublic } from './helpers'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const read = (name: string) => readPublic(payload, `/public/v1/${name}`)

const make = (collection: CollectionSlug, data: Record<string, unknown>) =>
  payload.create({ collection, data: data as never })

/** A stored route fix, and the same fix as the reads serve it. */
const stored = (fixId: string, region = 'X1') => ({ fixId, region })
const served = (fix: string, region = 'X1') => ({ fix, region })

/** Each file's own release, so a read serving another file's is caught. */
const setReleases = () =>
  payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      fix: {
        releaseVersion: 'EX-FIX',
        releaseDate: '2026-03-11',
        uploadedAt: new Date().toISOString(),
      },
      airway: { releaseVersion: 'EX-AIRWAY', releaseDate: '2026-03-12' },
      dp: { releaseVersion: 'EX-DP', releaseDate: '2026-03-13' },
    },
  })

describe.each([
  { name: 'fixes', list: 'fixes', version: 'EX-FIX', date: '2026-03-11' },
  { name: 'airways', list: 'airways', version: 'EX-AIRWAY', date: '2026-03-12' },
  { name: 'departure-procedures', list: 'procedures', version: 'EX-DP', date: '2026-03-13' },
])('GET /api/public/v1/$name', ({ name, list, version, date }) => {
  it('serves an empty list and a null release before any upload', async () => {
    const { status, body } = await read(name)

    expect(status).toBe(200)
    expect(body).toEqual({ release: { version: null, date: null }, [list]: [] })
  })

  it("serves its own file's version and date as release, and nothing else of the Global", async () => {
    await setReleases()

    const { body } = await read(name)

    expect(body).toEqual({ release: { version, date }, [list]: [] })
  })

  it('carries the public headers', async () => {
    const { headers } = await read(name)
    expectPublicHeaders(headers, 300)
  })

  it('gives a POST a 404', async () => {
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api/public/v1/${name}`, { method: 'POST' }),
    })
    expect(response.status).toBe(404)
  })
})

describe('the fixes served', () => {
  it('are in exactly the public shape, sorted by fix then region, with no name', async () => {
    await make('fixes', {
      fixId: 'EXFIXB',
      region: 'X1',
      kind: 'EXKIND-B',
      name: 'EXNAME-B',
      latitude: 40.5,
      longitude: -82.25,
      inArea: true,
    })
    await make('fixes', {
      fixId: 'EXFIXA',
      region: 'X1',
      kind: 'EXKIND-A1',
      name: 'EXNAME-A',
      latitude: 39,
      longitude: -84,
      inArea: true,
    })
    await make('fixes', {
      fixId: 'EXFIXA',
      region: 'X2',
      kind: 'EXKIND-A2',
      latitude: -10.125,
      longitude: 20.75,
      inArea: false,
    })

    const { body } = await read('fixes')

    expect(body.fixes).toEqual([
      {
        fix: 'EXFIXA',
        region: 'X1',
        kind: 'EXKIND-A1',
        latitude: 39,
        longitude: -84,
        inArea: true,
      },
      // Kept because a route names it, though outside the area.
      {
        fix: 'EXFIXA',
        region: 'X2',
        kind: 'EXKIND-A2',
        latitude: -10.125,
        longitude: 20.75,
        inArea: false,
      },
      {
        fix: 'EXFIXB',
        region: 'X1',
        kind: 'EXKIND-B',
        latitude: 40.5,
        longitude: -82.25,
        inArea: true,
      },
    ])
  })

  it('serve a missing kind as an empty string and a missing position as null', async () => {
    await make('fixes', { fixId: 'EXFIXA' })

    const { body } = await read('fixes')

    expect(body.fixes).toEqual([
      { fix: 'EXFIXA', region: '', kind: '', latitude: null, longitude: null, inArea: false },
    ])
  })
})

describe('the airways served', () => {
  it('are in exactly the public shape, sorted by id, their fixes in stored order', async () => {
    await make('airways', {
      airwayId: 'EXAW2',
      lowerAltitude: 18000,
      upperAltitude: 45000,
      fixes: [stored('EXFIXC'), stored('EXFIXA', 'X2'), stored('EXFIXB')],
    })
    await make('airways', {
      airwayId: 'EXAW1',
      lowerAltitude: 0,
      upperAltitude: 17999,
      fixes: [stored('EXFIXB')],
    })
    await make('airways', { airwayId: 'EXAW3', lowerAltitude: 100, upperAltitude: 200 })

    const { body } = await read('airways')

    expect(body.airways).toEqual([
      { id: 'EXAW1', lowerAltitude: 0, upperAltitude: 17999, fixes: [served('EXFIXB')] },
      {
        id: 'EXAW2',
        lowerAltitude: 18000,
        upperAltitude: 45000,
        fixes: [served('EXFIXC'), served('EXFIXA', 'X2'), served('EXFIXB')],
      },
      { id: 'EXAW3', lowerAltitude: 100, upperAltitude: 200, fixes: [] },
    ])
  })

  it('serve missing altitudes as null and a missing fix name or region as an empty string', async () => {
    await make('airways', { airwayId: 'EXAW1', fixes: [{}] })

    const { body } = await read('airways')

    expect(body.airways).toEqual([
      { id: 'EXAW1', lowerAltitude: null, upperAltitude: null, fixes: [{ fix: '', region: '' }] },
    ])
  })
})

describe('the departure procedures served', () => {
  it('are in exactly the public shape, sorted by id, every list in stored order', async () => {
    await make('departure-procedures', {
      procedureId: 'EXDP2',
      navCriteria: ['EXCRIT-B', 'EXCRIT-A'],
      commonRoute: [stored('EXFIXC'), stored('EXFIXA', 'X2')],
      airports: [
        {
          airport: 'KCVG',
          runwayTransitions: [
            { transitionId: 'EXRW2', fixes: [stored('EXFIXE'), stored('EXFIXD')] },
            { transitionId: 'EXRW1', fixes: [stored('EXFIXF')] },
          ],
        },
        { airport: 'KCMH', runwayTransitions: [] },
      ],
      transitions: [
        { transitionId: 'EXTR2', fixes: [stored('EXFIXH'), stored('EXFIXG')] },
        { transitionId: 'EXTR1', fixes: [stored('EXFIXI')] },
      ],
    })
    await make('departure-procedures', { procedureId: 'EXDP1' })
    await make('departure-procedures', { procedureId: 'EXDP3' })

    const { body } = await read('departure-procedures')

    expect(body.procedures).toEqual([
      { id: 'EXDP1', navCriteria: [], commonRoute: [], airports: [], transitions: [] },
      {
        id: 'EXDP2',
        navCriteria: ['EXCRIT-B', 'EXCRIT-A'],
        commonRoute: [served('EXFIXC'), served('EXFIXA', 'X2')],
        airports: [
          {
            airport: 'KCVG',
            runwayTransitions: [
              { id: 'EXRW2', fixes: [served('EXFIXE'), served('EXFIXD')] },
              { id: 'EXRW1', fixes: [served('EXFIXF')] },
            ],
          },
          { airport: 'KCMH', runwayTransitions: [] },
        ],
        transitions: [
          { id: 'EXTR2', fixes: [served('EXFIXH'), served('EXFIXG')] },
          { id: 'EXTR1', fixes: [served('EXFIXI')] },
        ],
      },
      { id: 'EXDP3', navCriteria: [], commonRoute: [], airports: [], transitions: [] },
    ])
  })

  it('serve a missing airport, transition id, fix name or region as an empty string', async () => {
    await make('departure-procedures', {
      procedureId: 'EXDP1',
      commonRoute: [{}],
      airports: [{ runwayTransitions: [{}] }],
      transitions: [{}],
    })

    const { body } = await read('departure-procedures')

    expect(body.procedures).toEqual([
      {
        id: 'EXDP1',
        navCriteria: [],
        commonRoute: [{ fix: '', region: '' }],
        airports: [{ airport: '', runwayTransitions: [{ id: '', fixes: [] }] }],
        transitions: [{ id: '', fixes: [] }],
      },
    ])
  })
})
