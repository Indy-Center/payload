import {
  APIError,
  createLocalReq,
  Forbidden,
  NotFound,
  type Payload,
  type TextField,
  type TextFieldSingleValidation,
} from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport, AirportPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { cell, heading, link, list, paragraph, row, state, text } from '../courseware/lexical'
import { image, invalid, removeUploads, upload } from '../partners/helpers'

/** An airport's pages (payload decision 0007): their fields' rules, their path, and who has them. */

let payload: Payload
let field: Airport
let other: Airport

beforeAll(async () => {
  payload = await testPayload()
})

const CID = '9000001'

const airport = (data: Record<string, unknown>): Promise<Airport> =>
  payload.create({ collection: 'airports', data: data as never, depth: 0 })

beforeEach(async () => {
  await resetDatabase(payload)
  field = await airport({ faa: 'XX1', editors: [CID] })
  other = await airport({ faa: 'XX2', editors: ['9000002'] })
})

afterEach(async () => {
  await removeUploads(payload)
})

type Options = { draft?: boolean; user?: User }
const access = ({ user }: Options) => (user ? { user, overrideAccess: false } : {})

/** Saves a new page, a draft unless told otherwise. */
const create = (data: Record<string, unknown> = {}, options: Options = {}): Promise<AirportPage> =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: field.id, title: 'Example page', ...data } as never,
    draft: options.draft ?? true,
    depth: 0,
    ...access(options),
  })

const save = (
  id: string,
  data: Record<string, unknown>,
  options: Options = {},
): Promise<AirportPage> =>
  payload.update({
    collection: 'airport-pages',
    id,
    data: data as never,
    draft: options.draft ?? true,
    depth: 0,
    ...access(options),
  })

const publish = (id: string, data: Record<string, unknown> = {}) =>
  save(id, { ...data, _status: 'published' }, { draft: false })

/** The page as readers have it, or with its newest draft. */
const read = (id: string, draft = false) =>
  payload.findByID({ collection: 'airport-pages', id, depth: 0, draft })

const SLUG_MESSAGE = 'Use lower-case letters, digits and hyphens, such as practice-areas.'
const TAKEN = 'This airport already has a page with that slug.'

describe("a page's slug", () => {
  it('is made from the title when left empty', async () => {
    expect((await create({ title: 'Café Loop & Return' })).slug).toBe('cafe-loop-return')
    expect((await create({ title: 'Second Example', slug: '' })).slug).toBe('second-example')
    expect((await create({ slug: 'my-own' })).slug).toBe('my-own')
  })

  it('stays when the title changes', async () => {
    const { id } = await create()
    expect((await save(id, { title: 'Renamed' })).slug).toBe('example-page')
  })

  it.each(['Upper', 'two words', 'under_score', 'a/b'])('is refused as "%s"', async (slug) => {
    expect(await invalid(create({ slug }))).toEqual([SLUG_MESSAGE])
  })

  it('is refused when a title has nothing to make one from, or it is emptied later', async () => {
    expect(await invalid(create({ title: '???' }))).toEqual([SLUG_MESSAGE])
    const { id } = await create()
    expect(await invalid(save(id, { slug: '' }))).toEqual([SLUG_MESSAGE])
  })

  it('may be the same on two airports, not twice on one', async () => {
    await create({ slug: 'example' })
    expect((await create({ slug: 'example', airport: other.id })).slug).toBe('example')
    expect(await invalid(create({ slug: 'example' }))).toEqual([TAKEN])
    const { id } = await create({ slug: 'another' })
    expect(await invalid(save(id, { slug: 'example' }))).toEqual([TAKEN])
  })

  it('is held by the published page and by its newest draft, not by an older draft', async () => {
    const { id } = await create({ slug: 'published' }, { draft: false })
    await publish(id)
    await save(id, { slug: 'older-draft' })
    await save(id, { slug: 'newest-draft' })

    expect(await invalid(create({ slug: 'published' }))).toEqual([TAKEN])
    expect(await invalid(create({ slug: 'newest-draft' }))).toEqual([TAKEN])
    expect((await create({ slug: 'older-draft' })).slug).toBe('older-draft')
  })

  // After a refused save the form checks its fields again, and a check that passes clears the
  // refusal's message.
  it('is still refused by the check a form makes after a refused save', async () => {
    const { id } = await create({ slug: 'mine' })
    await create({ slug: 'example' })
    const { config } = payload.collections['airport-pages']
    const { validate } = config.flattenedFields.find(({ name }) => name === 'slug') as TextField
    const req = await createLocalReq({}, payload)
    const check = (slug: string, page?: string, title = 'Example page') =>
      (validate as TextFieldSingleValidation)(slug, {
        collectionSlug: 'airport-pages',
        data: { airport: field.id, title, slug },
        event: 'onChange',
        id: page,
        operation: page ? 'update' : 'create',
        req,
      } as unknown as Parameters<TextFieldSingleValidation>[1])

    expect(await check('example')).toBe(TAKEN)
    expect(await check('example', id)).toBe(TAKEN)
    expect(await check('mine', id)).toBe(true)
    expect(await check('free')).toBe(true)
    // Left empty on a new page, the slug is the one the title would make.
    expect(await check('', undefined, 'Example')).toBe(TAKEN)
    expect(await check('', undefined, '???')).toBe(SLUG_MESSAGE)
    expect(await check('', undefined, 'Free')).toBe(true)
    expect(await check('', undefined, '')).toBe(true)
    expect(await check('', id)).toBe(SLUG_MESSAGE)
  })
})

describe("a page's title, summary and order", () => {
  it('needs a title, on a draft too', async () => {
    expect(await invalid(create({ title: '' }))).toEqual(['This field is required.'])
  })

  it('takes a summary of 300 characters and no more', async () => {
    expect(await invalid(create({ summary: 'x'.repeat(301) }))).toEqual([
      'Keep the summary to 300 characters.',
    ])
    expect((await create({ summary: 'x'.repeat(300) })).summary).toHaveLength(300)
  })

  it('has a whole number for its order, 0 unless given', async () => {
    expect((await create()).order).toBe(0)
    expect(await invalid(create({ slug: 'half', order: 1.5 }))).toEqual(['Use a whole number.'])
  })
})

describe("a page's body", () => {
  const linked = (fields: Record<string, unknown>, type = 'link') =>
    state([paragraph([{ ...link('made-up-link', fields, 'Made-up words'), type }])])
  const LINK_MESSAGE = 'Links start with https://.'

  it('keeps prose, images, tables and https links', async () => {
    const picture = await upload(payload, await image(40, 30))
    const body = state([
      heading('h2', 'Made-up heading'),
      paragraph([text('Bold and italic', 3)]),
      list('number', [[text('One')], [text('Two')]]),
      {
        type: 'upload',
        version: 3,
        format: '',
        id: 'made-up-upload',
        relationTo: 'media',
        value: picture.id,
        fields: null,
      },
      {
        type: 'table',
        version: 1,
        direction: 'ltr',
        format: '',
        indent: 0,
        children: [row([cell('Made up', 1)])],
      },
      ...linked({ linkType: 'custom', newTab: false, url: 'https://example.com' }).root.children,
    ])
    const { id } = await create({ body })
    expect((await read(id)).body).toEqual(body)
  })

  it.each(['http://example.com', 'mailto:someone@example.com', '/pilots/xx1/example-page'])(
    'refuses a link to %s, on a draft too',
    async (url) => {
      const fields = { linkType: 'custom', newTab: false, url }
      expect(await invalid(create({ body: linked(fields) }))).toEqual([LINK_MESSAGE])
      expect(await invalid(create({ body: linked(fields, 'autolink') }))).toEqual([LINK_MESSAGE])
    },
  )

  it("links to another page by its record, which a change of that page's slug leaves", async () => {
    const target = await create({ slug: 'target' })
    const doc = { relationTo: 'airport-pages', value: target.id }
    const { id } = await create({ body: linked({ linkType: 'internal', newTab: false, doc }) })
    await save(target.id, { slug: 'moved' })
    const [first] = (await read(id)).body!.root.children as unknown as {
      children: { fields: { doc: unknown } }[]
    }[]
    expect(first.children[0].fields.doc).toEqual(doc)
  })

  it('refuses a link to a record that is no page', async () => {
    const doc = { relationTo: 'airports', value: field.id }
    const body = linked({ linkType: 'internal', newTab: false, doc })
    // Payload's own message, naming the record.
    expect(await invalid(create({ body }))).toEqual([
      expect.stringContaining(
        'This field has the following invalid selections: {"relationTo":"airports"',
      ),
    ])
  })
})

describe("a page's path", () => {
  it('is its airport and slug, whatever was sent', async () => {
    const page = await create({ slug: 'example', path: '/somewhere/else' })
    expect(page.path).toBe('/pilots/xx1/example')
    expect((await save(page.id, { path: '/somewhere/else' })).path).toBe('/pilots/xx1/example')
  })

  it("follows a change of slug, the published page's only once that is published", async () => {
    const { id } = await create({ slug: 'before' })
    await publish(id)
    expect((await save(id, { slug: 'after' })).path).toBe('/pilots/xx1/after')
    expect((await read(id)).path).toBe('/pilots/xx1/before')
    expect((await publish(id)).path).toBe('/pilots/xx1/after')
    expect((await read(id)).path).toBe('/pilots/xx1/after')
  })
})

describe("a page's airport", () => {
  const NO_FAA = "That airport has no FAA identifier, so it can't have pages."

  it("can't change", async () => {
    const { id } = await create()
    const refusal = ['A page stays with its airport. Make a new page on the other airport.']
    expect(await invalid(save(id, { airport: other.id }))).toEqual(refusal)
    expect(await invalid(publish(id, { airport: other.id }))).toEqual(refusal)
    expect((await save(id, { airport: field.id, title: 'Renamed' })).title).toBe('Renamed')
  })

  it('needs an FAA identifier', async () => {
    const icaoOnly = await airport({ icao: 'KXXA' })
    expect(await invalid(create({ airport: icaoOnly.id }))).toEqual([NO_FAA])
  })

  it('is required, on a draft too', async () => {
    expect(await invalid(create({ airport: null }))).toEqual(['This field is required.'])
  })
})

describe("the form's save of a page with drafts", () => {
  const STALE =
    'Someone else saved this since you opened it. Reload the page and make your changes again.'
  const staleMessage = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      if (error instanceof APIError) return error.message
      throw error
    }
    throw new Error('Expected the save to be refused')
  }

  // The form sends the `updatedAt` it loaded, the newest draft's.
  it('is allowed draft after draft, and refused from an older one', async () => {
    const { id } = await create()
    await publish(id)
    const opened = await read(id, true)
    const first = await save(id, { title: 'First', updatedAt: opened.updatedAt })
    const second = await save(id, { title: 'Second', updatedAt: first.updatedAt })
    expect(second.title).toBe('Second')

    for (const { updatedAt } of [opened, first])
      expect(await staleMessage(save(id, { title: 'Stale', updatedAt }))).toBe(STALE)
    expect((await read(id, true)).title).toBe('Second')
    expect((await read(id)).title).toBe('Example page')
  })

  it('lands one of two drafts sent together from the same updatedAt', async () => {
    const { id, updatedAt } = await create()
    const sent = await Promise.allSettled(
      ['One', 'Two'].map((title) => save(id, { title, updatedAt })),
    )
    expect(sent.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    const refused = sent.find((result) => result.status === 'rejected')
    expect((refused as PromiseRejectedResult).reason.message).toBe(STALE)
  })
})

describe('who has pages', () => {
  const NOT_ALLOWED = 'You are not allowed to perform this action.'
  const account = (data: Partial<User>): Promise<User> =>
    payload.create({
      collection: 'users',
      data: { email: 'someone@example.com', password: 'example-password', ...data },
    })
  const forbidden = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      if (error instanceof Forbidden) return error.message
      throw error
    }
    throw new Error('Expected the request to be refused')
  }
  const list = (user: User) =>
    payload.find({ collection: 'airport-pages', draft: true, user, overrideAccess: false })
  const versions = (user: User) =>
    payload.findVersions({ collection: 'airport-pages', user, overrideAccess: false })
  const remove = (id: string, user: User) =>
    payload.delete({ collection: 'airport-pages', id, user, overrideAccess: false })

  it.each([['airports:editor'], ['cms:admin']] as const)('gives %s every page', async (role) => {
    const user = await account({ roles: [role] })
    const page = await create({}, { user })
    await create({ airport: other.id }, { user })
    expect((await save(page.id, { title: 'Renamed' }, { user })).title).toBe('Renamed')
    expect((await list(user)).totalDocs).toBe(2)
    // The newest draft of each: the first page's earlier one went when it was saved again.
    expect((await versions(user)).totalDocs).toBe(2)
    await remove(page.id, user)
    expect((await list(user)).totalDocs).toBe(1)
  })

  it("gives an airport's named editor that airport's pages, without deleting", async () => {
    const user = await account({ cid: CID })
    const theirs = await create({ airport: other.id })
    const mine = await create({}, { user })
    await save(mine.id, { title: 'Renamed' }, { user })

    expect((await list(user)).docs.map(({ id }) => id)).toEqual([mine.id])
    expect((await versions(user)).docs.map(({ parent }) => parent)).toEqual([mine.id])
    await expect(
      payload.findByID({
        collection: 'airport-pages',
        id: theirs.id,
        user,
        overrideAccess: false,
      }),
    ).rejects.toThrow(NotFound)
    expect(await forbidden(create({ slug: 'new', airport: other.id }, { user }))).toBe(NOT_ALLOWED)
    expect(await forbidden(save(theirs.id, { title: 'Renamed' }, { user }))).toBe(NOT_ALLOWED)
    expect(await forbidden(remove(mine.id, user))).toBe(NOT_ALLOWED)
    // Another airport's id in a shape the rule doesn't read is still refused.
    expect(await invalid(create({ slug: 'new', airport: [other.id] }, { user }))).toEqual([
      "That airport has no FAA identifier, so it can't have pages.",
    ])
  })

  it.each([
    ['a routing editor', { roles: ['routing:editor'] }],
    ['an account no airport names', { cid: '9000003' }],
  ] as [string, Partial<User>][])('refuses %s', async (_name, data) => {
    const user = await account(data)
    const { id } = await create()
    expect(await forbidden(list(user))).toBe(NOT_ALLOWED)
    expect(await forbidden(versions(user))).toBe(NOT_ALLOWED)
    expect(await forbidden(create({ slug: 'new' }, { user }))).toBe(NOT_ALLOWED)
    expect(await forbidden(save(id, { title: 'Renamed' }, { user }))).toBe(NOT_ALLOWED)
    expect(await forbidden(remove(id, user))).toBe(NOT_ALLOWED)
  })
})
