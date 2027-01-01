import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

let payload: Payload
let kxaa: string
let kxbb: string
let faaOnly: string
let jets: string

beforeAll(async () => {
  payload = await testPayload()
})

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()

const make = (extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'adars',
    data: {
      artcc: 'ZID',
      routeString: 'AAA.BBB.CCC',
      departures: [kxaa],
      arrivals: [kxbb],
      order: 10,
      ...extra,
    } as never,
  })

beforeEach(async () => {
  await resetDatabase(payload)
  kxaa = (await payload.create({ collection: 'airports', data: { icao: 'KXAA', faa: 'XAA' } })).id
  kxbb = (await payload.create({ collection: 'airports', data: { icao: 'KXBB' } })).id
  faaOnly = (await payload.create({ collection: 'airports', data: { faa: '1X1' } })).id
  jets = (
    await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'XJET', types: ['B738'] },
    })
  ).id
  await payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      centerReleases: [
        { artcc: 'ZID', file: 'adar', releaseVersion: 'EX-1', releaseDate: '2026-03-12' },
      ],
    },
  })
  const criteria = await payload.create({
    collection: 'nav-criteria',
    data: { facility: 'ZID', eramId: 'RNAV-DEPARTURE' },
  })
  await make({
    source: 'adar',
    adarId: 'EX-ADAR-1',
    routeString: 'A.TO.B',
    upperAltitude: 240,
    aircraftClasses: [jets],
    navRequirements: [{ criteria: criteria.id, priority: 1 }],
    faaComment: 'Example FAA comment',
    adminComment: 'Example admin note',
  })
  await make({ routeString: 'B.TO.A', departures: [kxbb], arrivals: [kxaa] })
  await make({ source: 'rmt', routeString: 'A.TO.F', arrivals: [faaOnly] })
  await make({
    routeString: 'EVENT.NOW',
    order: null,
    event: { name: 'Example fly-in', start: hours(-1), end: hours(2) },
  })
  await make({
    routeString: 'EVENT.OVER',
    order: null,
    event: { name: 'Example fly-out', start: hours(-5), end: hours(-1) },
  })
})

const read = (query = '') => readRouting(payload, `/routing/v1/adars${query}`)
const strings = (body: { adars: { routeString: string }[] }) =>
  body.adars.map((route) => route.routeString).sort()

describe('GET /api/routing/v1/adars', () => {
  it('serves the release and the routes of every source under adars, in the route shape', async () => {
    const { status, body } = await read()

    expect(status).toBe(200)
    expect(Object.keys(body).sort()).toEqual(['adars', 'release'])
    expect(body.release).toEqual({ version: 'EX-1', date: '2026-03-12' })
    expect(strings(body)).toEqual(['A.TO.B', 'A.TO.F', 'B.TO.A', 'EVENT.NOW'])
    expect(body.adars.map((route: { source: string }) => route.source).sort()).toEqual([
      'adar',
      'manual',
      'manual',
      'rmt',
    ])
    expect(body.adars.find((route: { id: string }) => route.id === 'EX-ADAR-1')).toEqual({
      id: 'EX-ADAR-1',
      source: 'adar',
      routeString: 'A.TO.B',
      departures: ['KXAA'],
      arrivals: ['KXBB'],
      lowerAltitude: 0,
      upperAltitude: 240,
      aircraftClasses: ['XJET'],
      navRequirements: [{ criteria: 'rnav-departure', priority: 1 }],
      order: 10,
      event: null,
    })
  })

  it('leaves out a silent route, which has no route string to serve', async () => {
    const before = (await read()).body
    await make({
      source: 'adar',
      adarId: 'EX-ADAR-2',
      routeString: null,
      silentRouteString: '..QQAAA..QQBBB.',
    })

    expect((await read()).body).toEqual(before)
  })

  it('keeps the departure and arrival filters', async () => {
    expect(strings((await read('?departure=KXAA')).body)).toEqual(['A.TO.B', 'A.TO.F', 'EVENT.NOW'])
    expect(strings((await read('?arrival=kxaa')).body)).toEqual(['B.TO.A'])
    expect(strings((await read('?departure=XAA&arrival=1X1')).body)).toEqual(['A.TO.F'])
    expect((await read('?departure=KZZZ')).body).toEqual({
      release: { version: 'EX-1', date: '2026-03-12' },
      adars: [],
    })
  })
})
