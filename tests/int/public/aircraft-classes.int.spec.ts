import type { Payload } from 'payload'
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

const read = () => readPublic(payload, '/public/v1/aircraft-classes')

describe('GET /api/public/v1/aircraft-classes', () => {
  it('serves each class in exactly the public shape, a missing label as an empty string', async () => {
    await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'XJET', label: 'Example jets', types: ['B738', 'A320'] },
    })
    await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'XLINE', carriers: ['QQB', 'QQA'] },
    })
    await payload.create({ collection: 'aircraft-classes', data: { code: 'XNONE' } })

    const { status, body } = await read()

    expect(status).toBe(200)
    expect(body).toEqual([
      { code: 'XJET', label: 'Example jets', types: ['B738', 'A320'], carriers: [] },
      { code: 'XLINE', label: '', types: [], carriers: ['QQB', 'QQA'] },
      { code: 'XNONE', label: '', types: [], carriers: [] },
    ])
  })

  it('answers 200 and an empty list when there are no classes', async () => {
    const { status, body } = await read()
    expect(status).toBe(200)
    expect(body).toEqual([])
  })

  it('carries the public headers', async () => {
    const { headers } = await read()
    expectPublicHeaders(headers, 300)
  })
})
