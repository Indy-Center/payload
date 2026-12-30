import type { Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Airport, AirportPage } from '@/payload-types'
import { testPayload } from '../courseware/helpers'
import { around, badNodes, storeText } from './bad-nodes'
import { clear, makeAirport, makePage, readPilots } from './helpers'

/** The airport reads answer whatever a text has stored in it (payload decision 0007). */

let payload: Payload
let airport: Airport
let page: AirportPage
let hidden: AirportPage

beforeAll(async () => {
  payload = await testPayload()
  await clear(payload)
  airport = await makeAirport(payload, { faa: 'XX1', name: 'Example Field' })
  page = await makePage(payload, airport, { title: 'Example page' })
  hidden = await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })
})

afterAll(() => clear(payload))

it.each([5, 'nonsense', {}, { root: 5 }, { root: [null] }, { root: { children: { a: 1 } } }])(
  'serves %j for a text as none',
  async (stored) => {
    await storeText(payload, ['airports', 'history', 'id'], airport.id, stored)
    const { status, body } = await readPilots(payload, 'airports/XX1')
    expect(status).toBe(200)
    expect(body.history).toBeNull()
  },
)

describe.each(badNodes)('%s', (_name, { node, served }) => {
  it.each([
    ['an airport’s history', 'airports/XX1', 'history'],
    ['a page’s body', 'airports/XX1/pages/example-page', 'body'],
    ['a preview’s body', 'airports/XX1/pages/example-page?preview=true', 'body'],
  ])('leaves the rest of %s as it is', async (_place, path, field) => {
    const stored = around(node(hidden.id))
    await storeText(payload, ['airports', 'history', 'id'], airport.id, stored)
    await storeText(payload, ['airport_pages', 'body', 'id'], page.id, stored)
    await storeText(payload, ['_airport_pages_v', 'version_body', 'parent_id'], page.id, stored)

    const { status, body } = await readPilots(payload, path)
    expect(status).toBe(200)
    expect(body[field]).toEqual(around(...served))
    expect(JSON.stringify(body)).not.toContain(hidden.id)
  })
})
