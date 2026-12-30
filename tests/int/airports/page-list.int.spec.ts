import { handleEndpoints, type Payload, type UIField } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { listPages } from '@/airports/page-list'
import { forPilots } from '@/airports/pilot-fields'
import config from '@/payload.config'
import type { Airport, AirportPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'

/** The pages listed on an airport's form (payload decision 0007): which, in what order, and to whom. */

let payload: Payload
let field: Airport
let other: Airport
let publisher: User
let named: User
let routing: User

const PASSWORD = 'example-password'

const account = (email: string, data: Partial<User>): Promise<User> =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, ...data } })
const airport = (data: Record<string, unknown>): Promise<Airport> =>
  payload.create({ collection: 'airports', data: data as never, depth: 0 })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  field = await airport({ faa: 'XX1', editors: ['9000001'] })
  other = await airport({ faa: 'XX2' })
  publisher = await account('publisher@example.com', { roles: ['airports:editor'] })
  named = await account('named@example.com', { cid: '9000001' })
  routing = await account('routing@example.com', { cid: '9000002', roles: ['routing:editor'] })
})

const page = (title: string, data: Record<string, unknown> = {}): Promise<AirportPage> =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: field.id, title, _status: 'draft', ...data } as never,
    depth: 0,
  })
const save = (id: string, data: Record<string, unknown>, draft: boolean) =>
  payload.update({ collection: 'airport-pages', id, data: data as never, draft, depth: 0 })

/** The list as the form reads it, over the REST API as this person. */
async function listed(user: User, of: Airport = field) {
  const { token } = await payload.login({
    collection: 'users',
    data: { email: user.email, password: PASSWORD },
  })
  return listPages(async (path) => {
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api${path}`, {
        headers: { Authorization: `JWT ${token}` },
      }),
    })
    const body = await response.json()
    if (response.ok) return { ok: true, body }
    return { ok: false, messages: [body.errors[0].message], errors: [], unreachable: false }
  }, of.id)
}

const lines = async (user: User, of?: Airport) => {
  const answer = await listed(user, of)
  if ('refused' in answer) throw new Error(answer.refused)
  return answer.pages.map(({ title, status }) => `${title}: ${status}`)
}

describe("the list of an airport's pages", () => {
  it('says whether each is published, a draft, or published with a newer draft', async () => {
    await page('Never published')
    await page('Live', { _status: 'published' })
    const reworded = await page('Before', { _status: 'published' })
    await save(reworded.id, { title: 'Reworded' }, true)
    const withdrawn = await page('Withdrawn', { _status: 'published' })
    await save(withdrawn.id, { _status: 'draft' }, false)

    expect(await lines(publisher)).toEqual([
      'Live: Published',
      'Never published: Draft',
      'Reworded: Published, with a newer draft',
      'Withdrawn: Draft',
    ])
  })

  it('is in order, then by title, and holds every page', async () => {
    for (let n = 11; n >= 1; n--) await page(`Page ${String(n).padStart(2, '0')}`, { order: 1 })
    await page('Last', { order: 2 })
    await page('First')

    const titles = (await lines(publisher)).map((line) => line.split(':')[0])
    expect(titles).toHaveLength(13)
    expect([titles[0], titles[1], titles[11], titles[12]]).toEqual([
      'First',
      'Page 01',
      'Page 11',
      'Last',
    ])
  })

  it("leaves out other airports' pages, and is empty with none", async () => {
    await page('Elsewhere', { airport: other.id })
    expect(await lines(publisher)).toEqual([])
    expect(await lines(publisher, other)).toEqual(['Elsewhere: Draft'])
  })

  it('is read by a named editor of the airport, and refused to a routing editor', async () => {
    await page('Example')
    expect(await lines(named)).toEqual(['Example: Draft'])
    expect(await listed(routing)).toEqual({
      refused: 'You are not allowed to perform this action.',
    })
  })
})

describe('the part of the form that holds it', () => {
  const shown = (user: User, on: Airport, operation: 'create' | 'update' = 'update') => {
    const pages = forPilots.fields.find((each) => 'name' in each && each.name === 'pages')
    const { condition } = (pages as UIField).admin!
    return condition!(on, on, { user: user as never, operation, blockData: {}, path: ['pages'] })
  }

  it("is shown to whoever may edit the airport's pages, once the airport is saved", () => {
    expect(shown(publisher, field)).toBe(true)
    expect(shown(named, field)).toBe(true)
    expect(shown(publisher, field, 'create')).toBe(false)
  })

  it('is not shown to anyone else, a routing editor named on another airport included', () => {
    expect(shown(routing, field)).toBe(false)
    expect(shown({ ...routing, cid: '9000001' }, other)).toBe(false)
    expect(shown({ ...routing, cid: '9000001' }, field)).toBe(true)
  })
})
