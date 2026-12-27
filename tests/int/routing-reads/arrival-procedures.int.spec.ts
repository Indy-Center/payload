import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

let payload: Payload

const path = '/routing/v1/arrival-procedures'

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  await payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      arrivalProcedures: { releaseDate: '2027-01-14' },
      departureProcedures: { releaseDate: '2026-12-17' },
    },
  })
  await payload.create({ collection: 'arrival-procedures', data: { procedureId: 'QXSTR2' } })
  await payload.create({
    collection: 'arrival-procedures',
    data: {
      procedureId: 'QXARR1',
      rnav: true,
      airports: ['XAA', 'XBB'],
      commonRoute: [
        { fixId: 'QXMID', region: 'X1' },
        { fixId: 'QXEND', region: 'X1' },
      ],
      transitions: [
        {
          transitionId: 'QXENA',
          fixes: [
            { fixId: 'QXENA', region: 'X2' },
            { fixId: 'QXMID', region: 'X1' },
          ],
        },
        { transitionId: 'QXENB', fixes: [{ fixId: 'QXENB', region: 'X2' }] },
      ],
    },
  })
})

describe(`GET /api${path}`, () => {
  it('serves every arrival by id, with the release of the arrivals and no Payload id', async () => {
    const { status, body } = await readRouting(payload, path)

    expect(status).toBe(200)
    expect(body).toEqual({
      release: { version: null, date: '2027-01-14' },
      procedures: [
        {
          id: 'QXARR1',
          rnav: true,
          airports: ['XAA', 'XBB'],
          commonRoute: [
            { fix: 'QXMID', region: 'X1' },
            { fix: 'QXEND', region: 'X1' },
          ],
          transitions: [
            {
              id: 'QXENA',
              fixes: [
                { fix: 'QXENA', region: 'X2' },
                { fix: 'QXMID', region: 'X1' },
              ],
            },
            { id: 'QXENB', fixes: [{ fix: 'QXENB', region: 'X2' }] },
          ],
        },
        { id: 'QXSTR2', rnav: false, airports: [], commonRoute: [], transitions: [] },
      ],
    })
  })

  it('answers 401 without the token', async () => {
    const { status, body } = await readRouting(payload, path, { token: null })
    expect({ status, body }).toEqual({ status: 401, body: { error: 'Unauthorized' } })
  })
})
