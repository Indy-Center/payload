import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

/**
 * Which of the stored classes and criteria the v1 reads serve. `v1-bodies` has whole bodies, for
 * what a set of files uploads, and `left-out-of-v1` what an upload brings that v1 can't carry; here
 * are the rows no file of ZID's makes. All of it is invented.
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
  (
    await payload.create({
      collection: 'aircraft-classes',
      data: { types: ['B738'], ...data } as never,
    })
  ).id

const makeRoute = (classes: string[], extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'adars',
    data: {
      artcc: 'ZID',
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

  it('leaves out a national class nobody has defined, or that its shape can’t carry', async () => {
    await makeClass({ facility: 'NAT', code: 'NATNOWHERE', defined: false })
    await makeClass({ facility: 'NAT', code: 'NATENGINE', engineTypes: ['J'] })
    await makeClass({ facility: 'NAT', code: 'NATSLOW', performance: { maxSpeedTas: 0 } })
    await makeClass({ facility: 'NAT', code: 'NATEMPTY', types: [] })
    await makeClass({ facility: 'NAT', code: 'NATPLAIN' })

    expect(await classCodes()).toEqual(['NATPLAIN'])
  })
})

describe('GET /api/routing/v1/adars', () => {
  it('leaves out a manual route that excludes a class', async () => {
    const plain = await makeClass({ facility: 'ZYY', code: 'QYPLAIN' })
    await makeRoute([], { routeString: '..QQIN.' })
    await makeRoute([], { routeString: '..QQOUT.', excludedAircraftClasses: [plain] })

    const { body } = await readRouting(payload, '/routing/v1/adars')

    expect(body.adars.map(({ routeString }: { routeString: string }) => routeString)).toEqual([
      '..QQIN.',
    ])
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
