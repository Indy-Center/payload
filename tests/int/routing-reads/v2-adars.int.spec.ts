import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'
import {
  adarFile,
  adrFile,
  classFile,
  makeEditor,
  readV2,
  upload,
  type AdarInFile,
  type ClassRef,
} from './v2-files'

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await makeEditor(payload)
})

const load = (site: string, records: Record<string, AdarInFile>, header = {}) =>
  upload(payload, editor, { 'ADAR.xml': adarFile(site, records, header) })
const read = () => readV2(payload, 'adars')

type Served = { artcc: string; id: string; [field: string]: unknown }
/** The one route served under this id. */
const routeOf = async (id: string) => {
  const found = ((await read()).adars as Served[]).filter((route) => route.id === id)
  expect(found).toHaveLength(1)
  return found[0]
}

describe('GET /routing/v2/adars', () => {
  it('serves a record’s every field in the files’ terms', async () => {
    await load('ZYY', {
      QYFULL: {
        order: 4,
        lower: 11000,
        upper: 23000,
        limit: 250,
        route: '..QQAAA..QQBBB.',
        clearance: 'QQ INVENTED TEXT',
        classes: [
          ['ZYY', 'QYIN'],
          ['ZYY', 'QYOUT', 'excluded'],
        ],
        criteria: [
          ['ZYY', 'QY-Mixed Case', 3],
          ['ZID', 'QD-PLAIN'],
        ],
        departureContent: ['..QQAAA..', '..QQCCC..'],
        destinationContent: ['.QQARR1.'],
      },
    })

    expect((await read()).adars).toEqual([
      {
        artcc: 'ZYY',
        id: 'QYFULL',
        source: 'adar',
        departures: ['KCMH'],
        arrivals: ['KIND'],
        lowerAltitude: 11000,
        upperAltitude: 23000,
        order: 4,
        event: null,
        routeString: '..QQAAA..QQBBB.',
        silentRouteString: null,
        clearanceSupportAlphas: 'QQ INVENTED TEXT',
        autoRouteLimit: 250,
        classCriteria: [
          { facility: 'ZYY', id: 'QYIN', isExcluded: false },
          { facility: 'ZYY', id: 'QYOUT', isExcluded: true },
        ],
        ierrCriteria: [
          { facility: 'ZYY', id: 'QY-Mixed Case', routePriority: 3 },
          { facility: 'ZID', id: 'QD-PLAIN', routePriority: null },
        ],
        departureContentCriteria: ['..QQAAA..', '..QQCCC..'],
        destinationContentCriteria: ['.QQARR1.'],
      },
    ])
  })

  it('serves both centers’ routes, two of one id among them, and a release for each', async () => {
    expect(await read()).toEqual({ releases: [], adars: [] })

    await load(
      'ZYY',
      { QQBOTH: { route: '..QQYYY.' }, QYROUTE: {} },
      { version: 'q2q2', date: '02-12-2027' },
    )
    await load('ZID', { QQBOTH: { route: '..QQDDD.' }, QDROUTE: {} })

    const { releases, adars } = await read()
    expect(releases).toEqual([
      { artcc: 'ZID', version: null, date: null },
      { artcc: 'ZYY', version: 'q2q2', date: '2027-02-12' },
    ])
    expect(
      adars.map(({ artcc, id, routeString }: Served) => `${artcc} ${id} ${routeString}`).toSorted(),
    ).toEqual([
      'ZID QDROUTE ..QQFIX.',
      'ZID QQBOTH ..QQDDD.',
      'ZYY QQBOTH ..QQYYY.',
      'ZYY QYROUTE ..QQFIX.',
    ])
  })

  it('serves a silent route, with clearance text or without, with no route string', async () => {
    await load('ZID', {
      QDSILENT: { silent: '..QQSIL.' },
      QDTEXT: { silent: '..QQSIL.', clearance: 'QQ INVENTED TEXT' },
    })

    const strings = { routeString: null, silentRouteString: '..QQSIL.' }
    expect(await routeOf('QDSILENT')).toMatchObject({ ...strings, clearanceSupportAlphas: null })
    expect(await routeOf('QDTEXT')).toMatchObject({
      ...strings,
      clearanceSupportAlphas: 'QQ INVENTED TEXT',
    })
  })

  it('leaves NATALL out of the classes: one for any aircraft has none included', async () => {
    await load('ZID', {
      QDANY: { classes: [['NAT', 'NATALL']] },
      QDANYBUT: {
        classes: [
          ['NAT', 'NATALL'],
          ['ZYY', 'QYOUT', 'excluded'],
        ],
      },
    })

    expect((await routeOf('QDANY')).classCriteria).toEqual([])
    expect((await routeOf('QDANYBUT')).classCriteria).toEqual([
      { facility: 'ZYY', id: 'QYOUT', isExcluded: true },
    ])
  })

  it('serves a route naming a class and a criteria no file defines', async () => {
    await load('ZID', {
      QDNOWHERE: { classes: [['ZYY', 'QYNOWHERE']], criteria: [['ZYY', 'QY-NOWHERE']] },
    })
    const classes = await payload.find({ collection: 'aircraft-classes' })
    expect(classes.docs.map(({ code, defined }) => [code, defined])).toEqual([['QYNOWHERE', false]])

    expect(await routeOf('QDNOWHERE')).toMatchObject({
      classCriteria: [{ facility: 'ZYY', id: 'QYNOWHERE', isExcluded: false }],
      ierrCriteria: [{ facility: 'ZYY', id: 'QY-NOWHERE', routePriority: null }],
    })
  })

  it('serves a route and an ADR naming a class with an engine filter, and v1 neither', async () => {
    const classes: ClassRef[] = [['ZYY', 'QYENGINE']]
    await upload(payload, editor, {
      'ACCriteria.xml': classFile([{ facility: 'ZYY', id: 'QYENGINE', engines: ['T'] }]),
      'ADAR.xml': adarFile('ZID', { QDENGINE: { classes }, QDROUTE: {} }),
      'ADR.xml': adrFile('ZID', { QDENGINEDEP: { classes }, QDDEP: {} }),
    })

    const classCriteria = [{ facility: 'ZYY', id: 'QYENGINE', isExcluded: false }]
    expect(await routeOf('QDENGINE')).toMatchObject({ classCriteria })
    const { adrs } = await readV2(payload, 'adrs')
    expect(adrs.find(({ id }: Served) => id === 'QDENGINEDEP')).toMatchObject({ classCriteria })
    expect((await readV2(payload, 'aircraft-classes')).classes).toMatchObject([
      { facility: 'ZYY', id: 'QYENGINE', defined: true, engineTypes: ['T'] },
    ])

    // v1's shape can't carry either.
    const v1 = async (name: 'adars' | 'adrs') =>
      (await readRouting(payload, `/routing/v1/${name}`)).body[name].map(({ id }: Served) => id)
    expect(await v1('adars')).toEqual(['QDROUTE'])
    expect(await v1('adrs')).toEqual(['QDDEP'])
  })

  it('serves a null facility for a class stored before classes had one', async () => {
    await load('ZID', { QDOLD: { classes: [['ZID', 'QDOLDCLASS']] } })
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query('update aircraft_classes set facility = null')

    expect((await routeOf('QDOLD')).classCriteria).toEqual([
      { facility: null, id: 'QDOLDCLASS', isExcluded: false },
    ])
  })

  it('serves every center’s manual and event routes, but an event route that has ended', async () => {
    await load('ZID', { QDROUTE: {} })
    const { docs } = await payload.find({ collection: 'adars', depth: 0 })
    const make = (artcc: string, routeString: string, data: object) =>
      payload.create({
        collection: 'adars',
        data: {
          artcc,
          routeString,
          departures: docs[0].departures,
          arrivals: docs[0].arrivals,
          ...data,
        } as never,
      })
    const hours = (from: number) => new Date(Date.now() + from * 3_600_000).toISOString()
    const window = { name: 'Example fly-in', start: hours(-5), end: hours(2) }

    const manual = await make('ZYY', '..QQHAND.', { order: 2 })
    await make('ZYY', '..QQOPEN.', { event: window })
    await make('ZYY', '..QQENDED.', { event: { ...window, end: hours(-1) } })
    await make('ZID', '..QQENDED.', { event: { ...window, end: hours(-1) } })

    const { adars } = await read()
    expect(
      adars.map(({ artcc, routeString }: Served) => `${artcc} ${routeString}`).toSorted(),
    ).toEqual(['ZID ..QQFIX.', 'ZYY ..QQHAND.', 'ZYY ..QQOPEN.'])
    const by = (routeString: string) =>
      adars.find((route: Served) => route.routeString === routeString)
    expect(by('..QQHAND.')).toMatchObject({
      id: manual.publicId,
      source: 'manual',
      order: 2,
      autoRouteLimit: null,
      departureContentCriteria: [],
      destinationContentCriteria: [],
    })
    expect(by('..QQOPEN.')).toMatchObject({ order: null, event: window })

    // Neither version serves one that has ended.
    const v1 = (await readRouting(payload, '/routing/v1/adars')).body
    expect(v1.adars.map(({ id }: Served) => id)).toEqual(['QDROUTE'])
  })

  it('narrows nothing by departure or arrival', async () => {
    await load('ZID', { QDROUTE: {} })
    const { adars } = await readV2(payload, 'adars?departure=KDAY&arrival=KDAY')
    expect(adars).toHaveLength(1)
  })
})
