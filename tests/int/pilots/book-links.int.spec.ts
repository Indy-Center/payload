import { createLocalReq, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { publishBook } from '@/books/publishing'
import { inTransaction } from '@/courseware/edition-actions'
import type { Airport, Book, BookPage } from '@/payload-types'
import { testPayload } from '../courseware/helpers'
import { link, paragraph, state, text } from '../courseware/lexical'
import { clear, makeAirport, makePage, readPilots } from './helpers'

/**
 * A link to a book's page in what the library reads of airports (payload decisions 0007 and 0008):
 * the page's path and title as its book's newest revision has them, or else the link's words.
 */

let payload: Payload
let airport: Airport
let book: Book
let bookPage: BookPage

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await clear(payload)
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
  airport = await makeAirport(payload, { faa: 'XX1', name: 'Example Field' })
})

afterAll(() => clear(payload))

async function publish() {
  const user = await payload.create({
    collection: 'users',
    data: {
      email: `${crypto.randomUUID()}@example.com`,
      password: 'example-password',
      roles: ['books:editor'],
    },
  })
  const req = await createLocalReq({ user: { ...user, collection: 'users' } as never }, payload)
  await inTransaction(req, () => publishBook(req, book.id, {}))
}

const linking = (type: 'link' | 'autolink' = 'link') => {
  const node = link(
    'made-up-link',
    { linkType: 'internal', newTab: false, doc: { relationTo: 'book-pages', value: bookPage.id } },
    'Made-up words',
  )
  return state([paragraph([{ ...node, type }])])
}

const words = () => state([paragraph([text('Made-up words')])])

const saveHistory = (type?: 'link' | 'autolink') =>
  payload.update({
    collection: 'airports',
    id: airport.id,
    data: { history: linking(type) } as never,
  })

/** The history, then the page's body as readers have it and as a preview. */
async function texts() {
  const found = []
  for (const [path, field] of [
    ['airports/XX1', 'history'],
    ['airports/XX1/pages/example-page', 'body'],
    ['airports/XX1/pages/example-page?preview=true', 'body'],
  ]) {
    const { status, body } = await readPilots(payload, path)
    expect(status, path).toBe(200)
    found.push(body[field])
  }
  return found
}

/** What each of those has for the linked page. */
const linked = async () =>
  (await texts()).map((body) => body.root.children[0].children[0].fields?.doc)

const thrice = <T>(value: T) => [value, value, value]

describe('a link to a book page, in an airport’s history and in its page’s body', () => {
  beforeEach(async () => {
    await saveHistory()
    await makePage(payload, airport, { title: 'Example page', body: linking() })
  })

  it('has the page’s path and title as published, until its book is published again', async () => {
    const doc = (slug: string, title: string) => ({
      relationTo: 'book-pages',
      value: { path: `/reference/example-manual/${slug}`, title },
    })
    await publish()
    await payload.update({
      collection: 'book-pages',
      id: bookPage.id,
      data: { title: 'Renamed', slug: 'renamed' },
    })
    expect(await linked()).toEqual(thrice(doc('linked-book-page', 'Linked book page')))

    await publish()
    expect(await linked()).toEqual(thrice(doc('renamed', 'Renamed')))
  })

  it('is its words while the book has never been published', async () => {
    expect(await texts()).toEqual(thrice(words()))
  })

  it('is its words when the newest revision doesn’t have the page', async () => {
    await publish()
    await payload.delete({ collection: 'book-pages', id: bookPage.id })
    await payload.create({
      collection: 'book-pages',
      data: { book: book.id, title: 'Another', order: 0 },
    })
    await publish()

    expect(await texts()).toEqual(thrice(words()))
  })

  it('is its words while the book is withdrawn', async () => {
    await publish()
    await payload.update({ collection: 'books', id: book.id, data: { withdrawn: true } })

    expect(await texts()).toEqual(thrice(words()))
  })
})

describe('a link saved as an autolink node', () => {
  it('is served by the same rule', async () => {
    await saveHistory('autolink')
    const history = async () => (await readPilots(payload, 'airports/XX1')).body.history
    expect(await history()).toEqual(words())

    await publish()
    expect((await history()).root.children[0].children[0].fields.doc.value).toEqual({
      path: '/reference/example-manual/linked-book-page',
      title: 'Linked book page',
    })
  })
})
