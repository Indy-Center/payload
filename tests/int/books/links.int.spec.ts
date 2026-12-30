import { createLocalReq, restoreVersionOperation, type CollectionSlug, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport, AirportPage, Book, BookPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { link, paragraph, state, text } from '../courseware/lexical'
import { image, invalid, removeUploads, upload } from '../partners/helpers'
import { uploadNode } from '../pilots/helpers'

/**
 * Links to and from book pages (payload decision 0008): each stores the page's record, never its
 * path. The rules every link has are in the airport pages' tests. Pictures are held to the same.
 */

let payload: Payload
let airport: Airport
let book: Book
let bookPage: BookPage
let airportPage: AirportPage

const EDITOR_CID = '9000001'

beforeAll(async () => {
  payload = await testPayload()
})

afterAll(() => removeUploads(payload))

beforeEach(async () => {
  await resetDatabase(payload)
  airport = await payload.create({
    collection: 'airports',
    data: { faa: 'XX1', editors: [EDITOR_CID] } as never,
  })
  book = await payload.create({
    collection: 'books',
    data: {
      title: 'Example Manual',
      category: 'guide',
      path: '/reference/example-manual',
      audience: 'staff',
    },
  })
  bookPage = await payload.create({
    collection: 'book-pages',
    data: { book: book.id, title: 'Linked book page', order: 0 },
    depth: 0,
  })
  airportPage = await payload.create({
    collection: 'airport-pages',
    data: { airport: airport.id, title: 'Linked airport page', _status: 'published' } as never,
    depth: 0,
  })
})

const NO_PAGE = "A link points to a page that doesn't exist."
const NO_PICTURE = "The text has a picture that doesn't exist."
/** An id as every record's is, that no record has. */
const NO_RECORD = '00000000-0000-7000-8000-000000000000'

const withFields = (fields: Record<string, unknown>) =>
  state([paragraph([link('made-up-link', fields, 'Made-up words')])])

const linkedTo = (relationTo: CollectionSlug, value: string | null) =>
  withFields({ linkType: 'internal', newTab: false, doc: { relationTo, value } })

const otherKind = (kind: 'book-pages' | 'airport-pages') =>
  kind === 'book-pages' ? 'airport-pages' : 'book-pages'

const custom = (url: string) =>
  state([paragraph([link('made-up-link', { linkType: 'custom', newTab: false, url }, 'Words')])])

let made = 0
/** The body as stored, of a new page with this one. */
const saveBookPage = async (body: unknown) => {
  const { id } = await payload.create({
    collection: 'book-pages',
    data: { book: book.id, title: `Linking page ${++made}`, order: 0, body } as never,
  })
  return (await payload.findByID({ collection: 'book-pages', id, depth: 0 })).body
}

describe("a book page's body", () => {
  it('links to a book page by its record, which a change of its path leaves', async () => {
    const body = linkedTo('book-pages', bookPage.id)
    const { id } = await payload.create({
      collection: 'book-pages',
      data: { book: book.id, title: 'Linking page', order: 0, body } as never,
    })
    await payload.update({ collection: 'book-pages', id: bookPage.id, data: { slug: 'moved' } })
    expect((await payload.findByID({ collection: 'book-pages', id, depth: 0 })).body).toEqual(body)
  })

  it('links to an airport page by its record', async () => {
    const body = linkedTo('airport-pages', airportPage.id)
    expect(await saveBookPage(body)).toEqual(body)
  })

  it('links to an https address and to no other, a path included', async () => {
    expect(await saveBookPage(custom('https://example.com'))).toEqual(custom('https://example.com'))
    for (const url of ['http://example.com', bookPage.path!])
      expect(await invalid(saveBookPage(custom(url)))).toEqual(['Links start with https://.'])
  })

  it('refuses a link to no page on a new page', async () => {
    for (const value of ['nonsense', NO_RECORD])
      expect(await invalid(saveBookPage(linkedTo('book-pages', value)))).toEqual([NO_PAGE])
  })
})

/** Each text that may link to pages, saved by someone who can't read the page it links to. */
type Place = {
  collection: 'book-pages' | 'airport-pages' | 'airports'
  field: 'body' | 'history'
  /** Whether it is a page's draft that is saved and read. */
  draft?: boolean
  saver: Partial<User>
  unread: 'book-pages' | 'airport-pages'
  /** A record with no text yet. */
  make: () => Promise<{ id: string }>
}

const makeAirportPage = (_status: 'draft' | 'published') => () =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: airport.id, title: 'Linking page', _status } as never,
    draft: _status === 'draft',
  })

const places: [string, Place][] = [
  [
    "a book page's body",
    {
      collection: 'book-pages',
      field: 'body',
      saver: { roles: ['books:editor'] },
      unread: 'airport-pages',
      make: () =>
        payload.create({
          collection: 'book-pages',
          data: { book: book.id, title: 'Linking page', order: 0 },
        }),
    },
  ],
  [
    "an airport page's draft",
    {
      collection: 'airport-pages',
      field: 'body',
      draft: true,
      saver: { cid: EDITOR_CID },
      unread: 'book-pages',
      make: makeAirportPage('draft'),
    },
  ],
  [
    'a published airport page',
    {
      collection: 'airport-pages',
      field: 'body',
      saver: { roles: ['airports:editor'] },
      unread: 'book-pages',
      make: makeAirportPage('published'),
    },
  ],
  [
    "an airport's history",
    {
      collection: 'airports',
      field: 'history',
      saver: { cid: EDITOR_CID },
      unread: 'book-pages',
      make: async () => airport,
    },
  ],
]

describe.each(places)('a link in %s', (_name, place) => {
  const { collection, field, draft = false, unread } = place
  let id: string
  let user: User

  beforeEach(async () => {
    id = (await place.make()).id
    user = await payload.create({
      collection: 'users',
      data: { email: 'saver@example.com', password: 'example-password', ...place.saver },
    })
  })

  const save = (value: unknown, more: Record<string, unknown> = {}) =>
    payload.update({
      collection,
      id,
      data: { [field]: value, ...more } as never,
      draft,
      depth: 0,
      user,
      overrideAccess: false,
    })

  const stored = async (depth = 0) =>
    (
      (await payload.findByID({ collection, id, depth, draft })) as unknown as Record<
        string,
        unknown
      >
    )[field] ?? null

  /** Both reads fill in what a link points at, and fail if the database can't look it up. */
  const readsAnswer = async () => {
    await stored(2)
    const { docs } = await payload.find({ collection, depth: 2, draft })
    expect(docs.map((doc) => doc.id)).toContain(id)
  }

  const linkedPage = () => (unread === 'book-pages' ? bookPage.id : airportPage.id)
  const deleteLinked = () => payload.delete({ collection: unread, id: linkedPage() })

  it.each([
    ['whose value is no id', () => linkedTo(unread, 'nonsense')],
    ['with no value', () => linkedTo(unread, null)],
    ['to an id that no page has', () => linkedTo(unread, NO_RECORD)],
    ['to a page of the other kind than it says', () => linkedTo(otherKind(unread), linkedPage())],
    ['to a record that is no page', () => linkedTo('books', book.id)],
    // Payload fills in the page of a link to an address too, if it has one.
    [
      'to an address, with a page whose value is no id',
      () =>
        withFields({
          linkType: 'custom',
          newTab: false,
          url: 'https://example.com',
          doc: { relationTo: unread, value: 'nonsense' },
        }),
    ],
  ])('is refused %s', async (_case, value) => {
    expect(await invalid(save(value()))).toEqual([NO_PAGE])
    expect(await stored()).toBeNull()
    await readsAnswer()
  })

  it("is saved to a page the saver can't read", async () => {
    // Books editors read the published ones.
    if (unread === 'airport-pages')
      await payload.update({
        collection: unread,
        id: linkedPage(),
        data: { _status: 'draft' },
      })
    const { docs } = await payload
      .find({ collection: unread, user, overrideAccess: false })
      .catch(() => ({ docs: [] }))
    expect(docs.map((doc) => doc.id)).not.toContain(linkedPage())
    const value = linkedTo(unread, linkedPage())
    await save(value)
    expect(await stored()).toEqual(value)
    await readsAnswer()
  })

  it('is saved again as it was once its page is deleted, and still read', async () => {
    const value = linkedTo(unread, linkedPage())
    await save(value)
    await deleteLinked()
    await readsAnswer()
    const words = state([...value.root.children, paragraph([text('More made-up words')])])
    await save(words)
    expect(await stored()).toEqual(words)
    await readsAnswer()
  })

  it('is refused to no page when added beside one whose page is deleted', async () => {
    const kept = linkedTo(unread, linkedPage())
    await save(kept)
    await deleteLinked()
    const added = state([...kept.root.children, ...linkedTo(unread, NO_RECORD).root.children])
    expect(await invalid(save(added))).toEqual([NO_PAGE])
    expect(await stored()).toEqual(kept)
  })

  it("passes the form's own check as it passes the save", async () => {
    const value = linkedTo(unread, linkedPage())
    await save(value)
    await deleteLinked()
    const { flattenedFields } = payload.collections[collection].config
    const config = flattenedFields.find((each) => each.name === field) as unknown as {
      validate: (value: unknown, options: unknown) => Promise<string | true>
    }
    const req = await createLocalReq({ user }, payload)
    // The form's check isn't told what was stored.
    const check = (sent: unknown) =>
      config.validate(sent, {
        ...config,
        collectionSlug: collection,
        data: { [field]: sent },
        event: 'onChange',
        id,
        operation: 'update',
        preferences: { fields: {} },
        req,
        siblingData: { [field]: sent },
      })
    expect(await check(value)).toBe(true)
    expect(await check(linkedTo(unread, NO_RECORD))).toBe(NO_PAGE)
  })
})

describe.each(places)('a picture in %s', (_name, place) => {
  const { collection, field, draft = false } = place
  let id: string
  let user: User

  beforeEach(async () => {
    id = (await place.make()).id
    user = await payload.create({
      collection: 'users',
      data: { email: 'saver@example.com', password: 'example-password', ...place.saver },
    })
  })

  const save = (value: unknown) =>
    payload.update({
      collection,
      id,
      data: { [field]: value } as never,
      draft,
      depth: 0,
      user,
      overrideAccess: false,
    })
  const stored = async () => {
    const record = await payload.findByID({ collection, id, depth: 0, draft })
    return (record as unknown as Record<string, unknown>)[field] ?? null
  }

  it.each([
    ['whose value is no id', () => 'nonsense'],
    ['whose value is an id that no picture has', () => NO_RECORD],
    ['whose value is the id of another kind of record', () => airport.id],
  ])('is refused %s', async (_case, value) => {
    expect(await invalid(save(state([uploadNode(value())])))).toEqual([NO_PICTURE])
    expect(await stored()).toBeNull()
  })

  it('is saved, and saved again once it is deleted, but no other is then added', async () => {
    const media = await upload(payload, await image(20, 10))
    const value = state([uploadNode(media.id)])
    await save(value)
    expect(await stored()).toEqual(value)

    await payload.delete({ collection: 'media', id: media.id })
    const words = state([...value.root.children, paragraph([text('More made-up words')])])
    await save(words)
    expect(await stored()).toEqual(words)

    const added = state([...value.root.children, uploadNode(NO_RECORD)])
    expect(await invalid(save(added))).toEqual([NO_PICTURE])
    expect(await stored()).toEqual(words)
  })
})

it("an airport page's older version is restored with a link whose page is deleted since", async () => {
  const { id } = await makeAirportPage('published')()
  const value = linkedTo('book-pages', bookPage.id)
  const update = (body: unknown) =>
    payload.update({ collection: 'airport-pages', id, data: { body } as never })
  await update(value)
  const { docs } = await payload.findVersions({
    collection: 'airport-pages',
    where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
  })
  await update(null)
  await payload.delete({ collection: 'book-pages', id: bookPage.id })
  // As the Versions view does: the Local API can't restore as a draft.
  const restored = await restoreVersionOperation({
    collection: payload.collections['airport-pages'],
    req: await createLocalReq({}, payload),
    overrideAccess: true,
    id: docs[0].id,
    draft: true,
    depth: 0,
  })
  expect(restored.body).toEqual(value)
})

describe('an airport', () => {
  it("links to a book page from a page's body, in a draft and published", async () => {
    const body = linkedTo('book-pages', bookPage.id)
    const { id } = airportPage
    const read = async (draft: boolean) =>
      (await payload.findByID({ collection: 'airport-pages', id, depth: 0, draft })).body
    await payload.update({
      collection: 'airport-pages',
      id,
      data: { body } as never,
      draft: true,
    })
    expect(await read(true)).toEqual(body)
    await payload.update({
      collection: 'airport-pages',
      id,
      data: { _status: 'published' },
    })
    expect(await read(false)).toEqual(body)
  })

  it('links to a book page from its history, which its named editor may save unread', async () => {
    const history = linkedTo('book-pages', bookPage.id)
    // They may edit the airport, and read no book.
    const user = await payload.create({
      collection: 'users',
      data: { email: 'named@example.com', password: 'example-password', cid: EDITOR_CID },
    })
    const as = { user, overrideAccess: false, depth: 0 } as const
    const { id } = airport
    await payload.update({ collection: 'airports', id, data: { history } as never, ...as })
    const read = await payload.findByID({ collection: 'airports', id, ...as })
    expect(read.history).toEqual(history)
    await payload.update({
      collection: 'airports',
      id,
      data: { city: 'Exampleton', history: read.history },
      ...as,
    })
    expect(await payload.findByID({ collection: 'airports', id, ...as })).toMatchObject({
      city: 'Exampleton',
      history,
    })
  })
})
