import type { Payload } from 'payload'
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

const read = (query = '') => readPublic(payload, `/public/v1/routes${query}`)

const make = (extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'routes',
    data: {
      routeString: 'AAA.BBB.CCC',
      departures: [kxaa],
      arrivals: [kxbb],
      order: 10,
      ...extra,
    } as never,
  })

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()
const strings = (body: { routes: { routeString: string }[] }) =>
  body.routes.map((route) => route.routeString).sort()

describe('GET /api/public/v1/routes', () => {
  it('serves an ADAR route and a manual route in exactly the public shape', async () => {
    await make({
      source: 'adar',
      adarId: 'EX-ADAR-1',
      routeString: 'ADAR.ROUTE',
      lowerAltitude: 0,
      upperAltitude: 240,
      aircraftClasses: [jets, props],
      navRequirements: [
        { criteria: 'rnav-departure', priority: 1 },
        { criteria: 'point-to-point' },
      ],
      faaComment: 'Example FAA comment',
      adminComment: 'Example admin note',
      autoRouteLimit: 5,
    })
    const manual = await make({ routeString: 'MANUAL.ROUTE', departures: [kxaa, kxbb] })

    const { status, body } = await read()

    expect(status).toBe(200)
    expect(Object.keys(body).sort()).toEqual(['release', 'routes'])
    const adar = body.routes.find((route: { id: string }) => route.id === 'EX-ADAR-1')
    expect(adar).toEqual({
      id: 'EX-ADAR-1',
      source: 'adar',
      routeString: 'ADAR.ROUTE',
      departures: ['KXAA'],
      arrivals: ['KXBB'],
      lowerAltitude: 0,
      upperAltitude: 240,
      aircraftClasses: expect.arrayContaining(['XJET', 'XPRP']),
      navRequirements: [
        { criteria: 'rnav-departure', priority: 1 },
        { criteria: 'point-to-point', priority: null },
      ],
      order: 10,
      event: null,
    })
    expect(adar.aircraftClasses).toHaveLength(2)
    const served = body.routes.find(
      (route: { routeString: string }) => route.routeString === 'MANUAL.ROUTE',
    )
    expect(Object.keys(served).sort()).toEqual(Object.keys(adar).sort())
    expect(served.id).toBe(manual.publicId)
    expect(served.id).not.toBe(String(manual.id))
    expect(served).toMatchObject({
      source: 'manual',
      aircraftClasses: [],
      navRequirements: [],
      event: null,
    })
    expect([...served.departures].sort()).toEqual(['KXAA', 'KXBB'])
  })

  it('leaves out the fields that are not public', async () => {
    await make({
      source: 'adar',
      adarId: 'EX-ADAR-2',
      faaComment: 'Example FAA comment',
      adminComment: 'Example admin note',
      autoRouteLimit: 5,
    })
    const { body } = await read()
    const text = JSON.stringify(body)
    for (const name of ['adminComment', 'faaComment', 'autoRouteLimit', 'editedSinceUpload'])
      expect(text).not.toContain(name)
    for (const value of ['Example FAA comment', 'Example admin note', 'icao', 'faa', 'createdAt'])
      expect(text).not.toContain(value)
    expect(Object.keys(body.routes[0]).sort()).toEqual(
      [
        'id',
        'source',
        'routeString',
        'departures',
        'arrivals',
        'lowerAltitude',
        'upperAltitude',
        'aircraftClasses',
        'navRequirements',
        'order',
        'event',
      ].sort(),
    )
  })

  it('leaves out an ended event route, and serves a current and a future one with their times', async () => {
    const event = (name: string, start: string, end: string) => ({
      source: 'manual',
      routeString: name,
      order: null,
      event: { name, start, end },
    })
    const currentTimes = { start: hours(-1), end: hours(2) }
    const futureTimes = { start: hours(24), end: hours(30) }
    await make(event('ENDED', hours(-5), hours(-1)))
    await make(event('CURRENT', currentTimes.start, currentTimes.end))
    await make(event('FUTURE', futureTimes.start, futureTimes.end))
    await make({ routeString: 'PERMANENT' })

    const { body } = await read()

    expect(strings(body)).toEqual(['CURRENT', 'FUTURE', 'PERMANENT'])
    const current = body.routes.find((r: { routeString: string }) => r.routeString === 'CURRENT')
    expect(current.order).toBeNull()
    expect(current.event).toEqual({ name: 'CURRENT', ...currentTimes })
    expect(Object.keys(current.event).sort()).toEqual(['end', 'name', 'start'])
    const future = body.routes.find((r: { routeString: string }) => r.routeString === 'FUTURE')
    expect(future.event).toEqual({ name: 'FUTURE', ...futureTimes })
    expect(Object.keys(future.event).sort()).toEqual(['end', 'name', 'start'])
  })

  it('serves an airport that has only an FAA identifier by it, and finds it by it', async () => {
    await make({ routeString: 'FROM.FAA', departures: [faaOnly] })
    await make({ routeString: 'TO.FAA', arrivals: [faaOnly] })

    const all = await read()
    expect(
      all.body.routes.find((r: { routeString: string }) => r.routeString === 'FROM.FAA'),
    ).toMatchObject({
      departures: ['1X1'],
    })
    expect(
      all.body.routes.find((r: { routeString: string }) => r.routeString === 'TO.FAA'),
    ).toMatchObject({
      arrivals: ['1X1'],
    })
    expect(strings((await read('?departure=1X1')).body)).toEqual(['FROM.FAA'])
    expect(strings((await read('?arrival=1x1')).body)).toEqual(['TO.FAA'])
  })

  describe('filters', () => {
    beforeEach(async () => {
      await make({ routeString: 'A.TO.B' })
      await make({ routeString: 'B.TO.A', departures: [kxbb], arrivals: [kxaa] })
      await make({ routeString: 'A.TO.F', arrivals: [faaOnly] })
    })

    it('departure alone', async () => {
      expect(strings((await read('?departure=KXAA')).body)).toEqual(['A.TO.B', 'A.TO.F'])
    })

    it('arrival alone', async () => {
      expect(strings((await read('?arrival=KXAA')).body)).toEqual(['B.TO.A'])
    })

    it('both, as a pair', async () => {
      expect(strings((await read('?departure=KXAA&arrival=KXBB')).body)).toEqual(['A.TO.B'])
      expect(strings((await read('?departure=KXBB&arrival=KXBB')).body)).toEqual([])
    })

    it('lower-case input', async () => {
      expect(strings((await read('?departure=kxaa&arrival=kxbb')).body)).toEqual(['A.TO.B'])
    })

    it('matches an airport by its FAA identifier too', async () => {
      expect(strings((await read('?departure=XAA')).body)).toEqual(['A.TO.B', 'A.TO.F'])
    })

    it('an unknown code answers 200 with no routes and still the release', async () => {
      const { status, body } = await read('?departure=KZZZ')
      expect(status).toBe(200)
      expect(body).toEqual({ release: { version: null, date: null }, routes: [] })
      expect((await read('?arrival=KZZZ')).body.routes).toEqual([])
      expect((await read('?departure=KXAA&arrival=KZZZ')).body.routes).toEqual([])
    })
  })

  it('serves release as the ADAR version and date, null before an upload', async () => {
    expect((await read()).body.release).toEqual({ version: null, date: null })

    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: {
        adar: { releaseVersion: 'EX-1', releaseDate: '2026-03-12' },
        airport: { releaseVersion: 'EX-AIRPORT', releaseDate: '2026-01-01' },
      },
    })
    const { body } = await read()
    expect(body.release).toEqual({ version: 'EX-1', date: '2026-03-12' })
    expect(JSON.stringify(body)).not.toContain('EX-AIRPORT')
    expect(JSON.stringify(body)).not.toContain('uploadedAt')
  })

  it('carries the public headers', async () => {
    const { headers } = await read()
    expectPublicHeaders(headers, 300)
  })

  it('makes a fixed number of queries however many routes there are', async () => {
    const count = async () => {
      let queries = 0
      const pool = (payload.db as unknown as { pool: { query: (...a: unknown[]) => unknown } }).pool
      const original = pool.query
      pool.query = function (this: unknown, ...args: unknown[]) {
        queries += 1
        return original.apply(this, args)
      }
      try {
        await read()
      } finally {
        pool.query = original
      }
      return queries
    }
    await make({ aircraftClasses: [jets] })
    const one = await count()
    for (let i = 0; i < 6; i++) await make({ routeString: `R${i}`, aircraftClasses: [jets, props] })
    expect(await count()).toBe(one)
    expect(one).toBe(4)
  })
})
