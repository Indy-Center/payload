import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

/**
 * Which of the stored classes and criteria the v1 reads serve. `v1-bodies` has whole bodies, for
 * what a set of files uploads; here are the rows no file of ZID's makes. All of it is invented.
 */

let payload: Payload
let airport: string

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  airport = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
})

const makeClass = async (data: Record<string, unknown>) =>
  (await payload.create({ collection: 'aircraft-classes', data: data as never })).id

const makeRoute = (classes: string[], extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'adars',
    data: {
      routeString: '..QQAAA.',
      departures: [airport],
      arrivals: [airport],
      order: 1,
      aircraftClasses: classes,
      ...extra,
    } as never,
  })

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()
const event = (start: number, end: number) => ({
  order: null,
  event: { name: 'Example fly-in', start: hours(start), end: hours(end) },
})

async function classCodes() {
  const { status, body } = await readRouting(payload, '/routing/v1/aircraft-classes')
  expect(status).toBe(200)
  return body.map(({ code }: { code: string }) => code)
}

describe('GET /api/routing/v1/aircraft-classes', () => {
  it('serves the national classes and those a served route names', async () => {
    await makeClass({ facility: 'NAT', code: 'NATQQ' })
    await makeClass({ facility: 'ZYY', code: 'QYUNNAMED' })
    await makeRoute([await makeClass({ facility: 'ZYY', code: 'QYMANUAL' })])
    await makeRoute([await makeClass({ facility: 'ZID', code: 'QDEVENT' })], event(-1, 1))
    await makeRoute([await makeClass({ facility: 'ZID', code: 'QDENDED' })], event(-3, -1))

    expect(await classCodes()).toEqual(['NATQQ', 'QDEVENT', 'QYMANUAL'])
  })

  it('leaves out a class nobody has defined, or with a filter its shape can’t carry', async () => {
    const made = [
      await makeClass({ facility: 'NAT', code: 'NATNOWHERE', defined: false }),
      await makeClass({ facility: 'ZYY', code: 'QYENGINE', types: ['B738'], engineTypes: ['J'] }),
      await makeClass({ facility: 'ZYY', code: 'QYCLIMB', performance: { maxSpeedTas: 0 } }),
      await makeClass({ facility: 'ZYY', code: 'QYPLAIN', types: ['B738'] }),
    ]
    await makeRoute(made)

    expect(await classCodes()).toEqual(['QYPLAIN'])
  })
})

describe('GET /api/routing/v1/adrs', () => {
  it('lists the classes a crossing line includes, not one it excludes', async () => {
    await payload.create({
      collection: 'adrs',
      data: {
        adrId: 'QDDEP1',
        airports: [airport],
        lowerAltitude: 0,
        upperAltitude: 99900,
        order: 1,
        crossingLines: [
          {
            classCriteria: [
              { facility: 'ZYY', code: 'QYOUT', excluded: true },
              { facility: 'ZYY', code: 'QYIN', excluded: false },
            ],
          },
        ],
      },
    })

    const { body } = await readRouting(payload, '/routing/v1/adrs')

    expect(body.adrs[0].crossingLines[0].aircraftClasses).toEqual(['QYIN'])
  })
})

describe('GET /api/routing/v1/nav-criteria', () => {
  it('serves ZID’s criteria that a file defines', async () => {
    for (const data of [
      { facility: 'ZID', eramId: 'QD-ONE' },
      { facility: 'ZID', eramId: 'QD-NOWHERE', defined: false },
      { facility: 'ZYY', eramId: 'QD-ONE' },
      { facility: 'ZYY', eramId: 'QY-TWO' },
    ]) {
      await payload.create({ collection: 'nav-criteria', data })
    }

    const { status, body } = await readRouting(payload, '/routing/v1/nav-criteria')

    expect(status).toBe(200)
    expect(body.criteria.map(({ criteria }: { criteria: string }) => criteria)).toEqual(['qd-one'])
  })
})
