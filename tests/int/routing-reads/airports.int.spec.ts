import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const airport = (data: Record<string, unknown>) =>
  payload.create({ collection: 'airports', data: data as never })

const read = () => readRouting(payload, '/routing/v1/airports')

describe('GET /api/routing/v1/airports', () => {
  it('serves no airports before there are any', async () => {
    expect((await read()).body).toEqual({ airports: [] })
  })

  it('serves each airport as its code, name and position, and nothing else', async () => {
    await airport({
      icao: 'KXAA',
      faa: 'XAA',
      iata: 'XAA',
      name: 'Example Regional',
      state: 'ZZ',
      latitude: 39.5,
      longitude: -84.25,
      artcc: 'ZID',
    })

    const { status, body } = await read()

    expect(status).toBe(200)
    expect(body).toEqual({
      airports: [{ code: 'KXAA', name: 'Example Regional', latitude: 39.5, longitude: -84.25 }],
    })
  })

  it('serves an airport with no ICAO identifier by its FAA one, and a missing name as null', async () => {
    await airport({ faa: '1X1', latitude: 38, longitude: -85 })

    expect((await read()).body.airports).toEqual([
      { code: '1X1', name: null, latitude: 38, longitude: -85 },
    ])
  })

  it('leaves out an airport without both a latitude and a longitude', async () => {
    await airport({ icao: 'KXAA', latitude: 39.5, longitude: -84.25 })
    await airport({ icao: 'KXBB', name: 'No position' })
    await airport({ icao: 'KXCC', latitude: 40 })
    await airport({ icao: 'KXDD', longitude: -86 })
    // On the equator and the prime meridian is still a position.
    await airport({ icao: 'KXEE', latitude: 0, longitude: 0 })

    const codes = (await read()).body.airports.map((each: { code: string }) => each.code)

    expect(codes.sort()).toEqual(['KXAA', 'KXEE'])
  })

  it('serves airports of every center, and of none', async () => {
    await airport({ icao: 'KXAA', latitude: 39, longitude: -84, artcc: 'ZID' })
    await airport({ icao: 'KXBB', latitude: 41, longitude: -88, artcc: 'ZXX' })
    await airport({ icao: 'KXCC', latitude: 33, longitude: -84 })

    const codes = (await read()).body.airports.map((each: { code: string }) => each.code)

    expect(codes.sort()).toEqual(['KXAA', 'KXBB', 'KXCC'])
  })
})
