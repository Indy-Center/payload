import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { adarFile, adrFile, classFile, makeEditor, readV2, upload } from './v2-files'

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await makeEditor(payload)
})

const load = (files: Record<string, string>) => upload(payload, editor, files)
type Served = { facility: string | null; id: string; [field: string]: unknown }
const read = async (): Promise<Served[]> => (await readV2(payload, 'aircraft-classes')).classes
/** Each class served, such as "ZYY QYIN"; one marked as not defined ends in "?". */
const names = async () =>
  (await read()).map(({ facility, id, defined }) => `${facility} ${id}${defined ? '' : '?'}`)
const classOf = async (id: string) => {
  const found = (await read()).filter((each) => each.id === id)
  expect(found).toHaveLength(1)
  return found[0]
}

const NO_FILTERS = { aircraftTypes: null, carrierIds: null, engineTypes: null, performance: null }
const undefinedClass = (facility: string | null, id: string) => ({
  facility,
  id,
  label: '',
  defined: false,
  ...NO_FILTERS,
})

describe('GET /routing/v2/aircraft-classes', () => {
  it('serves each filter a class has, and null for each it does not', async () => {
    await load({
      'ACCriteria.xml': classFile([
        { facility: 'NAT', id: 'NATQENGINE', engines: ['T', 'J'] },
        {
          facility: 'NAT',
          id: 'NATQFAST',
          performance: {
            ClimbDescentIndicator: 'CLIMB',
            ReferenceAltitude: 150,
            PerfFilterOptional: { MinAltitudeRate: 0, MaxSpeedTAS: 410 },
          },
        },
        { facility: 'NAT', id: 'NATQLISTS', types: ['B738', 'E170'], carriers: ['QQA', 'QQB'] },
        { facility: 'NAT', id: 'NATQNONE' },
      ]),
    })

    const served = { facility: 'NAT', label: '', defined: true, ...NO_FILTERS }
    expect(await readV2(payload, 'aircraft-classes')).toEqual({
      classes: [
        { ...served, id: 'NATQENGINE', engineTypes: ['T', 'J'] },
        {
          ...served,
          id: 'NATQFAST',
          performance: {
            climbDescentIndicator: 'CLIMB',
            referenceAltitude: 150,
            minAltitudeRate: 0,
            maxAltitudeRate: null,
            minSpeedTas: null,
            maxSpeedTas: 410,
          },
        },
        {
          ...served,
          id: 'NATQLISTS',
          aircraftTypes: ['B738', 'E170'],
          carrierIds: ['QQA', 'QQB'],
        },
        { ...served, id: 'NATQNONE' },
      ],
    })
  })

  it('serves every national class, and each other that a record or line names', async () => {
    const types = ['B738']
    await load({
      'ACCriteria.xml': classFile([
        { facility: 'NAT', id: 'NATQUNNAMED', types },
        { facility: 'ZYY', id: 'QYUNNAMED', types },
        // Of the line's two, one facility's class of that id and not the other's.
        { facility: 'ZID', id: 'QQLINE', types },
        { facility: 'ZYY', id: 'QQLINE', types },
        ...['QYIN', 'QYOUT', 'QYADRIN', 'QYADROUT'].map((id) => ({ facility: 'ZYY', id, types })),
      ]),
    })
    await load({
      'ADAR.xml': adarFile('ZID', {
        QDROUTE: {
          classes: [
            ['ZYY', 'QYIN'],
            ['ZYY', 'QYOUT', 'excluded'],
          ],
        },
      }),
      'ADR.xml': adrFile('ZID', {
        QDDEP: {
          classes: [
            ['ZYY', 'QYADRIN'],
            ['ZYY', 'QYADROUT', 'excluded'],
          ],
          lines: [{ id: 'QDLINE', classes: [['ZYY', 'QQLINE', 'excluded']] }],
        },
      }),
    })

    expect(await names()).toEqual([
      'NAT NATQUNNAMED',
      'ZYY QQLINE',
      'ZYY QYADRIN',
      'ZYY QYADROUT',
      'ZYY QYIN',
      'ZYY QYOUT',
    ])
  })

  it('serves two facilities’ classes of one id, each with its own filters', async () => {
    await load({
      'ACCriteria.xml': classFile([
        { facility: 'ZYY', id: 'QQBOTH', types: ['E170'] },
        { facility: 'ZID', id: 'QQBOTH', types: ['B738'] },
      ]),
      'ADAR.xml': adarFile('ZYY', {
        QYROUTE: {
          classes: [
            ['ZYY', 'QQBOTH'],
            ['ZID', 'QQBOTH', 'excluded'],
          ],
        },
      }),
    })

    expect(await read()).toMatchObject([
      { facility: 'ZID', id: 'QQBOTH', aircraftTypes: ['B738'] },
      { facility: 'ZYY', id: 'QQBOTH', aircraftTypes: ['E170'] },
    ])
  })

  it('serves a class a route names and no file defines, with no filter', async () => {
    await load({ 'ADAR.xml': adarFile('ZID', { QDROUTE: { classes: [['ZYY', 'QYNOWHERE']] } }) })
    expect(await read()).toEqual([undefinedClass('ZYY', 'QYNOWHERE')])

    // What an editor fills in leaves it not defined, and so with no filter served.
    await payload.update({
      collection: 'aircraft-classes',
      where: { code: { equals: 'QYNOWHERE' } },
      data: { types: ['B738'], engineTypes: ['J'], performance: { maxSpeedTas: 300 } },
    })
    expect(await read()).toEqual([undefinedClass('ZYY', 'QYNOWHERE')])
  })

  it('serves once a class only crossing lines name and no file defines', async () => {
    await load({
      'ADR.xml': adrFile('ZID', {
        QDDEP1: {
          lines: [
            { id: 'QDLINE1', classes: [['ZYY', 'QYLINE']] },
            { id: 'QDLINE2', classes: [['ZYY', 'QYLINE', 'excluded']] },
          ],
        },
        QDDEP2: { lines: [{ id: 'QDLINE3', classes: [['ZID', 'QYLINE']] }] },
      }),
    })
    expect((await payload.count({ collection: 'aircraft-classes' })).totalDocs).toBe(0)

    expect(await read()).toEqual([undefinedClass('ZID', 'QYLINE'), undefinedClass('ZYY', 'QYLINE')])
  })

  it('serves a class only an open route names, and not one only an ended route does', async () => {
    const make = async (code: string, end: number) => {
      const hours = (from: number) => new Date(Date.now() + from * 3_600_000).toISOString()
      const named = await payload.create({
        collection: 'aircraft-classes',
        data: { facility: 'ZYY', code, label: `Example ${code}`, types: ['B738'] },
      })
      const airport = await payload.create({ collection: 'airports', data: { faa: code.slice(2) } })
      await payload.create({
        collection: 'adars',
        data: {
          artcc: 'ZYY',
          routeString: '..QQFIX.',
          departures: [airport.id],
          arrivals: [airport.id],
          event: { name: 'Example fly-in', start: hours(-5), end: hours(end) },
          aircraftClasses: [named.id],
        } as never,
      })
    }
    await make('QYAA1', 1)
    await make('QYAA2', -1)

    expect(await names()).toEqual(['ZYY QYAA1'])
    expect((await classOf('QYAA1')).label).toBe('Example QYAA1')
  })

  it('serves a null facility for a class stored before classes had one', async () => {
    await load({
      'ACCriteria.xml': classFile([{ facility: 'ZID', id: 'QDOLD', types: ['B738'] }]),
      'ADAR.xml': adarFile('ZID', { QDROUTE: { classes: [['ZID', 'QDOLD']] } }),
    })
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query('update aircraft_classes set facility = null')

    expect(await classOf('QDOLD')).toMatchObject({
      facility: null,
      defined: true,
      aircraftTypes: ['B738'],
    })
  })
})
