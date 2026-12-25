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

const read = () => readPublic(payload, '/public/v1/nav-criteria')

const make = (data: Record<string, unknown>) =>
  payload.create({ collection: 'nav-criteria', data: data as never })

describe('GET /api/public/v1/nav-criteria', () => {
  it('serves no criteria and a null release before any upload', async () => {
    const { status, body } = await read()

    expect(status).toBe(200)
    expect(body).toEqual({ release: { version: null, date: null }, criteria: [] })
  })

  it('serves every criteria in exactly the public shape, sorted by criteria', async () => {
    await make({
      eramId: 'EXAMPLE-POINT',
      group: 'EXGROUP-1',
      equipmentAnyOf: ['G', 'I'],
      qualificationJoin: 'all',
    })
    await make({
      eramId: 'EXAMPLE-DEPARTURE',
      group: 'EXGROUP-2',
      equipmentAllOf: ['R', 'Z'],
      surveillanceAnyOf: ['BDL'],
      qualificationJoin: 'any',
      qualifications: [
        { navClass: 'RNAV', phase: 'DEPARTURE', level: 1, method: 'EXMETHOD' },
        { navClass: 'RNP', phase: 'DEPARTURE', level: 2 },
      ],
    })
    await make({ eramId: 'EXAMPLE-ARRIVAL', qualificationJoin: 'all' })

    const { body } = await read()

    expect(body.criteria).toEqual([
      {
        criteria: 'example-arrival',
        equipmentAnyOf: [],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
      {
        criteria: 'example-departure',
        equipmentAnyOf: [],
        equipmentAllOf: ['R', 'Z'],
        surveillanceAnyOf: ['BDL'],
        qualificationJoin: 'any',
        qualifications: [
          { navClass: 'RNAV', phase: 'DEPARTURE', level: 1 },
          { navClass: 'RNP', phase: 'DEPARTURE', level: 2 },
        ],
      },
      {
        criteria: 'example-point',
        equipmentAnyOf: ['G', 'I'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
    ])
    const text = JSON.stringify(body)
    for (const hidden of ['group', 'EXGROUP', 'method', 'EXMETHOD', '"id"', 'createdAt'])
      expect(text).not.toContain(hidden)
  })

  it('serves release as the IERRCriteria version and date, and nothing else of the Global', async () => {
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: {
        ierrcriteria: {
          releaseVersion: 'EX-1',
          releaseDate: '2026-03-12',
          uploadedAt: new Date().toISOString(),
        },
        adar: { releaseVersion: 'EX-ADAR', releaseDate: '2026-01-01' },
      },
    })

    const { body } = await read()

    expect(body.release).toEqual({ version: 'EX-1', date: '2026-03-12' })
    expect(JSON.stringify(body)).not.toContain('EX-ADAR')
    expect(JSON.stringify(body)).not.toContain('uploadedAt')
  })

  it('carries the public headers', async () => {
    const { headers } = await read()
    expectPublicHeaders(headers, 300)
  })

  it('gives a POST a 404', async () => {
    const response = await handleEndpoints({
      config,
      request: new Request('http://localhost:3000/api/public/v1/nav-criteria', { method: 'POST' }),
    })
    expect(response.status).toBe(404)
  })
})
