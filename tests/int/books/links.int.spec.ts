import type { CollectionSlug, Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport, AirportPage, Book, BookPage } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { link, paragraph, state } from '../courseware/lexical'
import { invalid } from '../partners/helpers'

/**
 * Links to and from book pages (payload decision 0008): each stores the page's record, never its
 * path. The rules every link has are in the airport pages' tests.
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

const linkedTo = (relationTo: CollectionSlug, value: string) => {
  const fields = { linkType: 'internal', newTab: false, doc: { relationTo, value } }
  return state([paragraph([link('made-up-link', fields, 'Made-up words')])])
}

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

  it('refuses a link to a record that is no page', async () => {
    // Payload's own message, naming the record.
    expect(await invalid(saveBookPage(linkedTo('books', book.id)))).toEqual([
      expect.stringContaining(
        'This field has the following invalid selections: {"relationTo":"books"',
      ),
    ])
  })

  it('may be saved again once the page it links to is deleted', async () => {
    const body = linkedTo('book-pages', bookPage.id)
    const { id } = await payload.create({
      collection: 'book-pages',
      data: { book: book.id, title: 'Linking page', order: 0, body } as never,
    })
    await payload.delete({ collection: 'book-pages', id: bookPage.id })
    const saved = await payload.findByID({ collection: 'book-pages', id, depth: 0 })
    const again = await payload.update({
      collection: 'book-pages',
      id,
      data: { title: 'Renamed', body: saved.body },
    })
    expect(again.title).toBe('Renamed')
  })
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
