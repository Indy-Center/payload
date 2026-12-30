import type { Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport, BookPage } from '@/payload-types'
import { testPayload } from '../courseware/helpers'
import { link, paragraph, state, text } from '../courseware/lexical'
import { clear, makeAirport, makePage, readPilots } from './helpers'

/**
 * A link to a book's page in what the library reads (payload decisions 0007 and 0008). The reads
 * don't serve book pages' paths, so such a link is its words.
 */

let payload: Payload
let airport: Airport
let bookPage: BookPage

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await clear(payload)
  const book = await payload.create({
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

const linking = (type: 'link' | 'autolink' = 'link') => {
  const node = link(
    'made-up-link',
    { linkType: 'internal', newTab: false, doc: { relationTo: 'book-pages', value: bookPage.id } },
    'Made-up words',
  )
  return state([paragraph([{ ...node, type }])])
}

const words = () => state([paragraph([text('Made-up words')])])

describe('a link to a book page', () => {
  it.each(['link', 'autolink'] as const)(
    'saved as a %s node is its words in an airport’s history',
    async (type) => {
      await payload.update({
        collection: 'airports',
        id: airport.id,
        data: { history: linking(type) } as never,
      })

      const { status, body } = await readPilots(payload, 'airports/XX1')
      expect(status).toBe(200)
      expect(body.history).toEqual(words())
    },
  )

  it('is its words in an airport page’s body, read and previewed', async () => {
    await makePage(payload, airport, { title: 'Example page', body: linking() })

    for (const query of ['', '?preview=true']) {
      const { status, body } = await readPilots(payload, `airports/XX1/pages/example-page${query}`)
      expect(status).toBe(200)
      expect(body.body).toEqual(words())
    }
  })
})
