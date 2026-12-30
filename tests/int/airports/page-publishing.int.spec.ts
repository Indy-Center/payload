import { APIError, handleEndpoints, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import config from '@/payload.config'
import type { Airport, AirportPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { link, paragraph, state } from '../courseware/lexical'

/** Who publishes an airport's pages, and which versions are kept (payload decision 0007). */

let payload: Payload
let field: Airport
let named: User
let publisher: User

const CID = '9000001'
const PASSWORD = 'example-password'
const NOT_YOURS = 'An airport editor publishes pages. Save it as a draft.'
const NOT_ALLOWED = 'You are not allowed to perform this action.'

const account = (email: string, data: Partial<User>): Promise<User> =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, ...data } })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  field = await payload.create({
    collection: 'airports',
    data: { faa: 'XX1', editors: [CID] } as never,
    depth: 0,
  })
  named = await account('named@example.com', { cid: CID })
  publisher = await account('publisher@example.com', { roles: ['airports:editor'] })
})

/** A new page as the seed would make it, published under this title or a draft. */
const page = (title: string, status: 'draft' | 'published'): Promise<AirportPage> =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: field.id, slug: 'example-page', title, _status: status } as never,
    depth: 0,
  })

const update = (id: string, data: Record<string, unknown>, draft: boolean, user: User) =>
  payload.update({
    collection: 'airport-pages',
    id,
    data: data as never,
    draft,
    depth: 0,
    user,
    overrideAccess: false,
  })
const saveDraft = (id: string, title: string, user = publisher) => update(id, { title }, true, user)
const publish = (id: string, title: string) =>
  update(id, { title, _status: 'published' }, false, publisher)

/** The page's title and status as readers have it, or with its newest draft. */
async function seen(id: string, draft = false) {
  const { title, _status } = await payload.findByID({
    collection: 'airport-pages',
    id,
    depth: 0,
    draft,
  })
  return `${title}: ${_status}`
}

const versionsOf = async (id: string) =>
  (
    await payload.findVersions({
      collection: 'airport-pages',
      where: { parent: { equals: id } },
      sort: '-updatedAt',
      depth: 0,
      pagination: false,
    })
  ).docs
/** What is kept of a page, newest first. */
const kept = async (id: string) =>
  (await versionsOf(id)).map(({ version }) => `${version.title}: ${version._status}`)

async function refusal(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof APIError) return error.message
    throw error
  }
  throw new Error('Expected the save to be refused')
}

/** A request to the REST API, as the admin's screens send it. */
async function send(user: User, method: string, path: string, body?: Record<string, unknown>) {
  const { token } = await payload.login({
    collection: 'users',
    data: { email: user.email, password: PASSWORD },
  })
  const response = await handleEndpoints({
    config,
    request: new Request(`http://localhost:3000/api/airport-pages${path}`, {
      method,
      headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    }),
  })
  const json = await response.json()
  return { status: response.status, body: json, message: json.errors?.[0]?.message as unknown }
}

describe("an airport's named editor", () => {
  it('is refused a publish, of a new page and of a stored one', async () => {
    const data = { airport: field.id, title: 'New', _status: 'published' } as never
    const create = payload.create({
      collection: 'airport-pages',
      data,
      user: named,
      overrideAccess: false,
    })
    expect(await refusal(create)).toBe(NOT_YOURS)

    const { id } = await page('First', 'draft')
    for (const draft of [false, true]) {
      const save = update(id, { title: 'Changed', _status: 'published' }, draft, named)
      expect(await refusal(save)).toBe(NOT_YOURS)
    }
    expect(await seen(id, true)).toBe('First: draft')
  })

  it.each([
    ['the Publish button', '', { title: 'Changed', _status: 'published' }],
    ['Publish in the list', '?draft=true&where[title][exists]=true', { _status: 'published' }],
  ])('is refused by %s', async (_name, query, body) => {
    const { id } = await page('First', 'draft')
    const path = query ? `/${query}` : `/${id}`
    const sent = await send(named, 'PATCH', path, body)
    expect(sent).toMatchObject({ status: 403, message: NOT_YOURS })
    expect(await seen(id)).toBe('First: draft')
  })

  it.each([
    ['the Unpublish button', (id: string) => `/${id}?unpublishAllLocales=true`],
    ['a save as a draft over the page', (id: string) => `/${id}`],
    ['Unpublish in the list', () => '/?where[title][exists]=true'],
    ['an unpublish sent as a draft', (id: string) => `/${id}?draft=true&unpublishAllLocales=true`],
  ])('is refused %s, on a published page', async (_name, path) => {
    const { id } = await page('First', 'published')
    const sent = await send(named, 'PATCH', path(id), { _status: 'draft' })
    expect(sent).toMatchObject({ status: 403, message: NOT_YOURS })
    expect(await kept(id)).toEqual(['First: published'])
    expect(await seen(id)).toBe('First: published')
  })

  it('makes a draft of a published page, which readers keep as it was', async () => {
    const { id } = await page('First', 'published')
    await saveDraft(id, 'Second', named)
    expect(await seen(id)).toBe('First: published')
    expect(await seen(id, true)).toBe('Second: draft')
  })

  it('makes a draft too when the save says neither', async () => {
    const { id } = await page('First', 'published')
    await update(id, { title: 'Second' }, false, named)
    // Now over a newer draft, which such a save would put in place of the published page.
    await update(id, { title: 'Third' }, false, named)
    expect(await seen(id)).toBe('First: published')
    expect(await seen(id, true)).toBe('Third: draft')
  })

  it("can't publish by duplicating a published page", async () => {
    const { id } = await page('First', 'published')
    const sent = await send(named, 'POST', `/${id}/duplicate?draft=false`, { slug: 'copy' })
    expect(sent.status).toBe(200)
    expect(await seen(sent.body.doc.id)).toBe('First: draft')
  })

  it('is told by the admin that they may save and not publish', async () => {
    const { id } = await page('First', 'draft')
    const may = async (user: User, status: string) =>
      (await send(user, 'POST', `/access/${id}`, { _status: status })).body.update
    expect(await may(named, 'draft')).toBeTruthy()
    expect(await may(named, 'published')).toBeFalsy()
    expect(await may(publisher, 'published')).toBeTruthy()
  })
})

describe('publishing', () => {
  it.each([['airports:editor'], ['cms:admin']] as const)('is open to %s', async (role) => {
    const user = await account('other@example.com', { roles: [role] })
    const { id } = await page('First', 'draft')
    await update(id, { _status: 'published' }, false, user)
    expect(await seen(id)).toBe('First: published')

    const unpublished = await send(user, 'PATCH', `/${id}?unpublishAllLocales=true`, {
      _status: 'draft',
    })
    expect(unpublished.status).toBe(200)
    expect(await seen(id)).toBe('First: draft')
  })

  it('refuses a routing editor as it does any change of theirs', async () => {
    const routing = await account('routing@example.com', { roles: ['routing:editor'] })
    const { id } = await page('First', 'draft')
    expect(await refusal(update(id, { _status: 'published' }, false, routing))).toBe(NOT_ALLOWED)
  })
})

describe('what is kept of a page', () => {
  it('is the newest draft alone until it is published', async () => {
    const { id } = await page('One', 'draft')
    await saveDraft(id, 'Two')
    await saveDraft(id, 'Three')
    expect(await kept(id)).toEqual(['Three: draft'])
    await publish(id, 'Four')
    expect(await kept(id)).toEqual(['Four: published'])
  })

  it('is the published page, a newer draft, and the five published before it', async () => {
    const { id } = await page('Page 1', 'published')
    for (const n of [2, 3, 4, 5, 6, 7, 8]) {
      await saveDraft(id, `Draft a of ${n}`)
      await saveDraft(id, `Draft b of ${n}`)
      await publish(id, `Page ${n}`)
    }
    const published = [8, 7, 6, 5, 4, 3].map((n) => `Page ${n}: published`)
    expect(await kept(id)).toEqual(published)

    // Drafts push none of the history out, however many are saved.
    for (const n of [1, 2, 3]) await saveDraft(id, `Next ${n}`)
    expect(await kept(id)).toEqual(['Next 3: draft', ...published])
    expect(await seen(id)).toBe('Page 8: published')
  })

  it('leaves the versions of other pages', async () => {
    const other = await payload.create({
      collection: 'airport-pages',
      data: { airport: field.id, title: 'Other', _status: 'published' } as never,
    })
    await saveDraft(other.id, 'Other next')
    const { id } = await page('One', 'published')
    for (const n of [2, 3, 4, 5, 6, 7]) await publish(id, `Page ${n}`)
    expect(await kept(other.id)).toEqual(['Other next: draft', 'Other: published'])
  })

  // The page's Unpublish button, and Unpublish in the list.
  describe.each([
    ['the button', (id: string) => `/${id}?unpublishAllLocales=true`],
    ['the list', () => '/?where[slug][equals]=example-page'],
  ])('unpublished by %s', (_name, path) => {
    const unpublish = async (id: string) =>
      expect((await send(publisher, 'PATCH', path(id), { _status: 'draft' })).status).toBe(200)

    it('is the draft and the five versions published last, the one just live among them', async () => {
      const { id } = await page('Page 1', 'published')
      for (const n of [2, 3, 4, 5, 6, 7]) await publish(id, `Page ${n}`)
      await unpublish(id)
      const published = [7, 6, 5, 4, 3].map((n) => `Page ${n}: published`)
      expect(await kept(id)).toEqual(['Page 7: draft', ...published])
      expect(await seen(id)).toBe('Page 7: draft')
      expect(await seen(id, true)).toBe('Page 7: draft')

      await saveDraft(id, 'Next')
      expect(await kept(id)).toEqual(['Next: draft', ...published])
      await publish(id, 'Page 8')
      expect(await kept(id)).toEqual(['Page 8: published', ...published])
    })

    it('keeps the text that was live when the page is changed and published again', async () => {
      const { id } = await page('Page 1', 'published')
      await publish(id, 'Page 2')
      await unpublish(id)
      await saveDraft(id, 'Next')
      await publish(id, 'Page 3')
      expect(await kept(id)).toEqual([3, 2, 1].map((n) => `Page ${n}: published`))
      expect(await seen(id)).toBe('Page 3: published')
    })

    it('keeps the published page under a newer draft', async () => {
      const { id } = await page('Page 1', 'published')
      await saveDraft(id, 'Next')
      await unpublish(id)
      expect((await kept(id))[0]).toMatch(/: draft$/)
      expect((await kept(id)).slice(1)).toEqual(['Page 1: published'])
    })

    it('keeps each version once through two unpublishes in a row, and past a restore', async () => {
      const { id } = await page('Page 1', 'published')
      await publish(id, 'Page 2')
      await unpublish(id)
      await unpublish(id)
      const published = ['Page 2: published', 'Page 1: published']
      expect(await kept(id)).toEqual(['Page 2: draft', ...published])

      const restored = await send(
        publisher,
        'POST',
        `/versions/${await versionNamed(id, 'Page 1')}`,
      )
      expect(restored.status).toBe(200)
      expect(await kept(id)).toEqual(['Page 1: draft', ...published])
      expect(await seen(id)).toBe('Page 2: draft')

      await update(id, { _status: 'published' }, false, publisher)
      expect(await kept(id)).toEqual(['Page 1: published', ...published])
      await unpublish(id)
      expect(await kept(id)).toEqual(['Page 1: draft', 'Page 1: published', ...published])
    })

    it('keeps the version that was live whole, as it was', async () => {
      const { id } = await page('Page 1', 'published')
      const doc = { relationTo: 'airport-pages', value: id }
      const fields = { linkType: 'internal', newTab: false, doc }
      const body = state([paragraph([link('made-up-link', fields, 'Made-up words')])])
      const data = { body, summary: 'Made up', order: 3, _status: 'published' }
      await update(id, data, false, publisher)
      const [{ version: live }] = await versionsOf(id)
      await unpublish(id)
      const [draft, published] = await versionsOf(id)
      expect(published.version).toEqual(live)
      const { updatedAt } = draft.version
      expect(draft.version).toEqual({ ...live, _status: 'draft', updatedAt })
      expect([draft.latest, published.latest]).toEqual([true, false])
    })

    it('can be saved from the form as it then is', async () => {
      const { id } = await page('Page 1', 'published')
      await unpublish(id)
      const { updatedAt } = await payload.findByID({ collection: 'airport-pages', id, draft: true })
      const saved = await update(id, { title: 'Next', updatedAt }, true, publisher)
      expect(saved.title).toBe('Next')
    })

    it('leaves the versions of other pages', async () => {
      const other = await payload.create({
        collection: 'airport-pages',
        data: { airport: field.id, title: 'Other', _status: 'published' } as never,
      })
      await saveDraft(other.id, 'Other next')
      const before = await versionsOf(other.id)
      const { id } = await page('Page 1', 'published')
      await unpublish(id)
      await saveDraft(id, 'Next')
      expect(await versionsOf(other.id)).toEqual(before)
    })
  })
})

const versionNamed = async (id: string, title: string) =>
  (await versionsOf(id)).find(({ version }) => version.title === title)!.id

/** Payload's "Revert to published": the page as readers have it, read and sent back. */
describe('reverting to the published page', () => {
  const read = async (user: User, id: string) =>
    (await send(user, 'GET', `/${id}?locale=undefined&fallback-locale=null&depth=0`)).body
  const sendBack = (user: User, id: string, body: Record<string, unknown>) =>
    send(user, 'PATCH', `/${id}?locale=undefined&fallback-locale=null&depth=0`, body)
  const STALE =
    'Someone else saved this since you opened it. Reload the page and make your changes again.'

  const people: [string, () => User][] = [
    ['airports:editor', () => publisher],
    ['the named editor', () => named],
  ]
  it.each(people)('as %s discards the newer draft and changes nothing else', async (_n, who) => {
    const { id } = await page('Page 1', 'published')
    const fields = { linkType: 'custom', newTab: false, url: 'https://example.com' }
    const body = state([paragraph([link('made-up-link', fields, 'Made-up words')])])
    await update(id, { title: 'Page 2', body, _status: 'published' }, false, publisher)
    const before = await versionsOf(id)
    const live = await payload.findByID({ collection: 'airport-pages', id, depth: 0 })
    await saveDraft(id, 'Next')
    await saveDraft(id, 'Next again')

    const sent = await sendBack(who(), id, await read(who(), id))

    expect(sent).toMatchObject({
      status: 200,
      body: { doc: { title: 'Page 2', _status: 'published' }, message: 'Updated successfully.' },
    })
    expect(await payload.findByID({ collection: 'airport-pages', id, depth: 0 })).toEqual(live)
    expect(await seen(id, true)).toBe('Page 2: published')
    expect(await versionsOf(id)).toEqual(before)

    // The form now holds the page as it was sent, and saves from it.
    const { updatedAt } = sent.body.doc
    expect((await update(id, { title: 'After', updatedAt }, true, who())).title).toBe('After')
  })

  it('answers the same when there is no draft left to discard', async () => {
    const { id } = await page('Page 1', 'published')
    const before = await versionsOf(id)
    expect((await sendBack(named, id, await read(named, id))).status).toBe(200)
    expect(await versionsOf(id)).toEqual(before)
  })

  it('is refused as stale once the page has been published again', async () => {
    const { id } = await page('Page 1', 'published')
    await saveDraft(id, 'Next')
    const old = await read(publisher, id)
    await publish(id, 'Page 2')
    await saveDraft(id, 'Next again')
    expect(await sendBack(publisher, id, old)).toMatchObject({ status: 409, message: STALE })
    expect(await seen(id)).toBe('Page 2: published')
    expect(await seen(id, true)).toBe('Next again: draft')
  })

  it('is not what a form opened before the draft sends: that is refused as stale', async () => {
    const { id } = await page('Page 1', 'published')
    const opened = await read(publisher, id)
    await saveDraft(id, 'Next', named)
    for (const [body, query] of [
      [{ ...opened, title: 'Mine' }, ''],
      [{ ...opened, title: 'Mine', _status: 'draft' }, '?draft=true'],
      [opened, '?draft=true'],
      [{ updatedAt: opened.updatedAt, _status: 'published' }, ''],
    ] as const) {
      const sent = await send(publisher, 'PATCH', `/${id}${query}`, body)
      expect(sent).toMatchObject({ status: 409, message: STALE })
    }
    expect(await seen(id, true)).toBe('Next: draft')
  })

  it('is refused while someone else is editing the page', async () => {
    const { id } = await page('Page 1', 'published')
    await saveDraft(id, 'Next', named)
    const lock = (user: User) =>
      payload.create({
        collection: 'payload-locked-documents',
        data: {
          document: { relationTo: 'airport-pages', value: id },
          user: { relationTo: 'users', value: user.id },
        },
      })
    const { id: theirs } = await lock(named)
    const sent = await sendBack(publisher, id, await read(publisher, id))
    expect(sent).toMatchObject({
      status: 423,
      message: `Document with ID ${id} is currently locked by another user and cannot be updated.`,
    })
    expect(await seen(id, true)).toBe('Next: draft')

    await payload.delete({ collection: 'payload-locked-documents', id: theirs })
    await lock(publisher)
    expect((await sendBack(publisher, id, await read(publisher, id))).status).toBe(200)
    expect(await seen(id, true)).toBe('Page 1: published')
  })

  it('is refused to someone without the page, who loses nothing of it', async () => {
    const { id } = await page('Page 1', 'published')
    const body = await read(publisher, id)
    await saveDraft(id, 'Next')
    const stranger = await account('stranger@example.com', { cid: '9000003' })
    const sent = await sendBack(stranger, id, body)
    expect(sent).toMatchObject({ status: 403, message: NOT_ALLOWED })
    expect(await seen(id, true)).toBe('Next: draft')
  })
})

describe('restoring a version', () => {
  // "Restore this version" sends `draft=false`, "Restore as draft" sends `draft=true`.
  it.each([
    ['airports:editor', 'false'],
    ['airports:editor', 'true'],
    ['the named editor', 'false'],
  ])('as %s with draft=%s makes the newest draft', async (who, draft) => {
    const { id } = await page('Page 1', 'published')
    for (const n of [2, 3, 4, 5, 6]) await publish(id, `Page ${n}`)
    await saveDraft(id, 'Next')

    const user = who === 'airports:editor' ? publisher : named
    const version = await versionNamed(id, 'Page 1')
    const restored = await send(user, 'POST', `/versions/${version}?draft=${draft}`)

    expect(restored.status).toBe(200)
    expect(await seen(id)).toBe('Page 6: published')
    expect(await kept(id)).toEqual([
      'Page 1: draft',
      ...[6, 5, 4, 3, 2, 1].map((n) => `Page ${n}: published`),
    ])

    await update(id, { _status: 'published' }, false, publisher)
    expect(await seen(id)).toBe('Page 1: published')
  })

  it('is refused by any way that would change what readers get', async () => {
    const { id } = await page('Page 1', 'published')
    await publish(id, 'Page 2')
    const restore = payload.restoreVersion({
      collection: 'airport-pages',
      id: await versionNamed(id, 'Page 1'),
    })
    expect(await refusal(restore)).toBe('Restore a page as a draft, then publish it.')
    expect(await seen(id)).toBe('Page 2: published')
  })

  it('is refused to someone without the page', async () => {
    const { id } = await page('Page 1', 'published')
    const stranger = await account('stranger@example.com', { cid: '9000003' })
    const sent = await send(stranger, 'POST', `/versions/${await versionNamed(id, 'Page 1')}`)
    expect(sent).toMatchObject({ status: 403, message: NOT_ALLOWED })
    expect(await kept(id)).toEqual(['Page 1: published'])
  })
})
