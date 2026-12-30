import type { Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Book, BookPage, User } from '@/payload-types'
import { callEndpoint, testPayload } from '../courseware/helpers'
import { around, badNodes, storeText } from '../pilots/bad-nodes'
import { clear, makeAirport, makePage } from '../pilots/helpers'

/** The library's read of a book's page answers whatever its body has stored (payload 0008). */

let payload: Payload
let editor: User
let book: Book
let page: BookPage
let hidden: string

beforeAll(async () => {
  payload = await testPayload()
  await clear(payload)
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['books:editor'] },
  })
  book = await payload.create({
    collection: 'books',
    data: { title: 'Sample', category: 'guide', path: '/shelf/sample', audience: 'staff' },
  })
  page = await payload.create({
    collection: 'book-pages',
    data: { book: book.id, title: 'Opening', order: 0 },
    depth: 0,
  })
  const airport = await makeAirport(payload, { faa: 'XX1' })
  hidden = (await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })).id
})

afterAll(() => clear(payload))

/** Payload can neither save nor read a text that has these, but a book's body is read under it. */
const noNodes = [null, 5, 'nonsense'].map(
  (value) =>
    [
      `${JSON.stringify(value)} for a node`,
      { node: () => value, served: [] as unknown[] },
    ] as const,
)

describe.each([...badNodes, ...noNodes])('%s', (_name, { node, served }) => {
  it('leaves the rest of the page’s body as it is, published and in a preview', async () => {
    await storeText(payload, ['book_pages', 'body', 'id'], page.id, around(node(hidden)))
    const published = await callEndpoint(payload, `/library/books/${book.id}/publish`, {
      method: 'post',
      user: editor,
      body: { note: 'Made-up change' },
    })
    expect(published.status, JSON.stringify(published.body)).toBe(200)

    for (const query of ['', '&preview=true']) {
      const path = `/library/pages?path=/shelf/sample/opening${query}`
      const { status, body } = await callEndpoint(payload, path)
      expect(status, query).toBe(200)
      expect(body.body, query).toEqual(around(...served))
      expect(JSON.stringify(body), query).not.toContain(hidden)
    }
  })
})
