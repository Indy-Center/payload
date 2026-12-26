import config from '@payload-config'
import { handleEndpoints, type Payload } from 'payload'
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

const read = (query = '') => readPublic(payload, `/public/v1/cdrs${query}`)

const make = (code: string, extra: Record<string, unknown> = {}) =>
  payload.create({
    collection: 'cdrs',
    data: {
      code,
      origin: 'KCVG',
      destination: 'KATL',
      routeString: 'KCVG QQAAA KATL',
      coordinationRequired: false,
      ...extra,
    } as never,
  })

const uploadedAt = '2026-03-12T14:30:00.000Z'

/** A CDR with every field, the unserved among them, one with only what is required, and a third. */
const makeThree = async () => {
  await make('XCVGATL2', {
    departureFix: 'QQAAA',
    routeString: 'KCVG QQAAA QQBBB KATL',
    departureCenter: 'ZQD',
    arrivalCenter: 'ZQA',
    traversedCenters: 'ZQT ZQU',
    coordinationRequired: true,
    play: 'QQPLAY',
    navEquipment: 3,
  })
  await make('XCVGATL1')
  await make('XDAYORD1', {
    origin: 'KDAY',
    destination: 'KORD',
    departureFix: 'QQCCC',
    routeString: 'KDAY QQCCC KORD',
    navEquipment: 1,
  })
}

const full = {
  code: 'XCVGATL2',
  departure: 'KCVG',
  arrival: 'KATL',
  departureFix: 'QQAAA',
  routeString: 'KCVG QQAAA QQBBB KATL',
  coordinationRequired: true,
  navEquipment: 3,
}

const bare = {
  code: 'XCVGATL1',
  departure: 'KCVG',
  arrival: 'KATL',
  departureFix: null,
  routeString: 'KCVG QQAAA KATL',
  coordinationRequired: false,
  navEquipment: null,
}

const other = {
  code: 'XDAYORD1',
  departure: 'KDAY',
  arrival: 'KORD',
  departureFix: 'QQCCC',
  routeString: 'KDAY QQCCC KORD',
  coordinationRequired: false,
  navEquipment: 1,
}

const codes = async (query: string) => {
  const { status, body } = await read(query)
  expect(status).toBe(200)
  return (body.cdrs as { code: string }[]).map((cdr) => cdr.code)
}

describe('GET /api/public/v1/cdrs', () => {
  it('serves no CDRs and a null upload date before any upload', async () => {
    const { status, body } = await read()

    expect(status).toBe(200)
    expect(body).toStrictEqual({ file: { uploadedAt: null }, cdrs: [] })
  })

  it('serves every CDR in exactly the public shape, by code, with the upload date', async () => {
    await makeThree()
    await payload.updateGlobal({ slug: 'adaptation-data', data: { cdrs: { uploadedAt } } })

    const { status, headers, body } = await read()

    expect(status).toBe(200)
    expectPublicHeaders(headers, 300)
    expect(body).toStrictEqual({ file: { uploadedAt }, cdrs: [bare, full, other] })
  })

  it('serves nothing that is not in the contract', async () => {
    const uploader = await payload.create({
      collection: 'users',
      data: { email: 'uploader@example.test', password: 'made-up-password' },
    })
    await makeThree()
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: {
        cdrs: { uploadedAt, uploadedBy: uploader.id, releaseVersion: 'EX-CDR' },
        adar: { releaseVersion: 'EX-ADAR' },
      },
    })

    const { body } = await read()

    const text = JSON.stringify(body)
    const hidden = [
      'departureCenter',
      'arrivalCenter',
      'traversedCenters',
      'play',
      'uploadedBy',
      'ZQD',
      'ZQA',
      'ZQT',
      'QQPLAY',
      'uploader@example.test',
      String(uploader.id),
      'EX-CDR',
      'EX-ADAR',
      '"id"',
      'createdAt',
      'updatedAt',
    ]
    for (const value of hidden) expect(text).not.toContain(value)
    const { docs } = await payload.find({ collection: 'cdrs' })
    expect(docs).toHaveLength(3)
    for (const { id } of docs) expect(text).not.toContain(String(id))
  })

  it('serves a navigation equipment number that is not 1, 2 or 3 as null', async () => {
    await make('XCVGATL1', { navEquipment: 1.5 })
    await make('XCVGATL2', { navEquipment: 2 })

    const { body } = await read()

    expect(body.cdrs.map((cdr: { navEquipment: unknown }) => cdr.navEquipment)).toEqual([null, 2])
  })

  it('gives a POST a 404', async () => {
    const response = await handleEndpoints({
      config,
      request: new Request('http://localhost:3000/api/public/v1/cdrs', { method: 'POST' }),
    })
    expect(response.status).toBe(404)
  })

  describe('departure and arrival', () => {
    beforeEach(async () => {
      await make('XCVGATL1')
      await make('XCVGORD1', { destination: 'KORD' })
      await make('XDAYATL1', { origin: 'KDAY' })
    })

    it('keeps the CDRs from the departure', async () => {
      expect(await codes('?departure=KCVG')).toEqual(['XCVGATL1', 'XCVGORD1'])
    })

    it('keeps the CDRs to the arrival', async () => {
      expect(await codes('?arrival=KATL')).toEqual(['XCVGATL1', 'XDAYATL1'])
    })

    it('keeps the CDRs of the pair, given both', async () => {
      expect(await codes('?departure=KCVG&arrival=KORD')).toEqual(['XCVGORD1'])
    })

    it('takes lower case', async () => {
      expect(await codes('?departure=kday&arrival=katl')).toEqual(['XDAYATL1'])
    })

    it('gives an empty list, with the upload date, for a code that matches nothing', async () => {
      await payload.updateGlobal({ slug: 'adaptation-data', data: { cdrs: { uploadedAt } } })

      for (const query of ['?departure=CVG', '?arrival=ZZZZ', '?departure=KCVG&arrival=KDAY']) {
        const { status, body } = await read(query)

        expect(status).toBe(200)
        expect(body).toStrictEqual({ file: { uploadedAt }, cdrs: [] })
      }
    })
  })
})
