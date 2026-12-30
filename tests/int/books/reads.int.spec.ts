import { handleEndpoints, type Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import config from '@/payload.config'
import type { Book, BookPage, User } from '@/payload-types'
import { callEndpoint, endpointResponse, testPayload, TOKEN } from '../courseware/helpers'
import { heading, link, paragraph, state, text } from '../courseware/lexical'
import { image, upload } from '../partners/helpers'
import { clear, makeAirport, makePage as makeAirportPage, uploadNode } from '../pilots/helpers'

/** What the library reads of books and their pages (payload decision 0008). */

let payload: Payload
let editor: User

const OTHER_APPS = {
  ICT_API_TOKEN: 'test-ict-token',
  COMMUNITY_API_TOKEN: 'test-community-token',
  TRAINING_API_TOKEN: 'test-training-token',
}
const NOT_FOUND = { status: 404, body: { error: 'Not found' } }

beforeAll(async () => {
  Object.assign(process.env, OTHER_APPS)
  payload = await testPayload()
})

beforeEach(async () => {
  await clear(payload)
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['books:editor'] },
  })
})

afterAll(() => clear(payload))

/** A book at `/shelf/<slug>`, unless told otherwise. */
const makeBook = (title: string, data: Partial<Book> = {}): Promise<Book> => {
  const slug = data.slug ?? title.toLowerCase().replaceAll(' ', '-')
  return payload.create({
    collection: 'books',
    data: { title, slug, category: 'guide', path: `/shelf/${slug}`, audience: 'staff', ...data },
  })
}

const saveBook = (id: string, data: Partial<Book>) =>
  payload.update({ collection: 'books', id, data })

const makePage = (
  book: Book,
  title: string,
  data: Record<string, unknown> = {},
): Promise<BookPage> =>
  payload.create({
    collection: 'book-pages',
    data: { book: book.id, title, order: 0, ...data } as never,
    depth: 0,
  })

const savePage = (id: string, data: Partial<BookPage>) =>
  payload.update({ collection: 'book-pages', id, data })

async function publish(book: Book, sent: { approvedBy?: string; note?: string } = {}) {
  const { status, body } = await callEndpoint(payload, `/library/books/${book.id}/publish`, {
    method: 'post',
    user: editor,
    body: sent,
  })
  expect(status, JSON.stringify(body)).toBe(200)
}

/** A book with one page, published. */
async function makePublished(title: string, data: Partial<Book> = {}) {
  const book = await makeBook(title, data)
  const page = await makePage(book, 'Opening')
  await publish(book, { approvedBy: 'An Example Approver' })
  return { book, page }
}

const read = (path: string) => callEndpoint(payload, `/library/${path}`)
const readPage = (path: string, query = '') => read(`pages?path=${path}${query}`)

const titles = async (query = '') =>
  (await read(`books${query}`)).body.books.map(({ title }: { title: string }) => title)

const words = (value: string) => state([paragraph([text(value)])])

const linkTo = (relationTo: 'book-pages' | 'airport-pages', id: string, value: string) =>
  link(
    'made-up-link',
    { linkType: 'internal', newTab: false, doc: { relationTo, value: id } },
    value,
  )

describe('every library read of books', () => {
  const READS = [
    'books',
    'books/sample',
    'books/sample?preview=true',
    'pages?path=/shelf/sample/opening',
    'pages?path=/shelf/sample/opening&preview=true',
  ]

  it.each(READS)('%s answers the library alone, and is never stored', async (path) => {
    await makePublished('Sample')

    for (const token of [null, '', 'wrong', ...Object.values(OTHER_APPS)])
      expect(await callEndpoint(payload, `/library/${path}`, { token }), String(token)).toEqual({
        status: 401,
        body: { error: 'Unauthorized' },
      })
    // Nor does being signed in open one.
    expect(
      (await callEndpoint(payload, `/library/${path}`, { token: null, user: editor })).status,
    ).toBe(401)

    const response = await endpointResponse(payload, `/library/${path}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it.each([
    ['books/none', 404],
    ['books?category=none', 400],
    ['pages', 400],
    ['pages?path=/none', 404],
  ])('%s is a %i that is never stored either', async (path, status) => {
    const response = await endpointResponse(payload, `/library/${path}`)
    expect(response.status).toBe(status)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('stand beside the book form’s routes, whatever a book’s slug is', async () => {
    const { book } = await makePublished('Sample')
    await makePublished('Named status', { slug: 'status' })
    // A slug may look like an id: it is still read as a slug.
    await makePublished('Named by an id', { slug: book.id, path: '/shelf/by-id' })

    const call = async (path: string) => {
      const response = await handleEndpoints({
        config,
        request: new Request(`http://localhost:3000/api/library/${path}`, {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      })
      return { status: response.status, body: await response.json() }
    }
    expect((await call('books/status')).body.title).toBe('Named status')
    expect((await call(`books/${book.id}`)).body.title).toBe('Named by an id')
    expect((await call('books/sample/status')).status).toBe(401)
    expect((await call('pages?path=%2FShelf%2FSAMPLE%2Fopening%2F')).body.title).toBe('Opening')
  })
})

describe('GET /api/library/books', () => {
  it('lists the served books by category then title', async () => {
    // Published out of order: neither the list's order nor its reverse.
    await makePublished('Handbook', { category: 'handbook' })
    await makePublished('Policy A', { category: 'policy' })
    await makePublished('Guide', { category: 'guide' })
    await makePublished('Policy B', { category: 'policy' })
    await makePublished('Staff handbook', { category: 'staff-handbook' })
    const { book } = await makePublished('Withdrawn')
    await saveBook(book.id, { withdrawn: true })
    await makePage(await makeBook('Never published'), 'Opening')

    expect(await titles()).toEqual(['Policy A', 'Policy B', 'Handbook', 'Staff handbook', 'Guide'])
  })

  it('gives each book as its newest revision has it, with the audience it has now', async () => {
    const { book } = await makePublished('Sample', { summary: 'The first words.' })
    await saveBook(book.id, { title: 'Second title', summary: '' })
    await publish(book)
    await saveBook(book.id, { title: 'Not yet', summary: 'Not yet.', audience: 'everyone' })

    const { body } = await read('books')
    expect(body).toEqual({
      books: [
        {
          title: 'Second title',
          slug: 'sample',
          path: '/shelf/sample',
          category: 'guide',
          audience: 'everyone',
          summary: '',
          revision: 2,
          publishedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
          approvedBy: '',
        },
      ],
    })
  })

  it('narrows to a category, an audience or both', async () => {
    await makePublished('Closed guide')
    await makePublished('Open policy', { category: 'policy', audience: 'everyone' })
    await makePublished('Open guide', { audience: 'everyone' })

    expect(await titles('?category=guide')).toEqual(['Closed guide', 'Open guide'])
    expect(await titles('?audience=everyone')).toEqual(['Open policy', 'Open guide'])
    expect(await titles('?category=guide&audience=staff')).toEqual(['Closed guide'])
    expect(await titles('?category=handbook')).toEqual([])
  })

  it('refuses a category or an audience there isn’t', async () => {
    for (const value of ['none', '', 'Guide', 'guide&category=policy'])
      expect(await read(`books?category=${value}`), value).toEqual({
        status: 400,
        body: { error: 'Unknown category' },
      })
    for (const value of ['none', '', 'STAFF'])
      expect(await read(`books?audience=${value}`), value).toEqual({
        status: 400,
        body: { error: 'Unknown audience' },
      })
  })
})

describe('GET /api/library/books/:slug', () => {
  it('gives the book and its tree in order at every level, without bodies', async () => {
    const book = await makeBook('Sample', { category: 'policy', summary: 'What it says.' })
    const last = await makePage(book, 'Last', { order: 2 })
    const first = await makePage(book, 'First', { order: 1, summary: 'Where it starts.' })
    await makePage(book, 'Alike B', { order: 5, parent: first.id })
    await makePage(book, 'Alike A', { order: 5, parent: first.id })
    const middle = await makePage(book, 'Middle', { order: 3, parent: first.id })
    await makePage(book, 'Deep', { parent: middle.id, body: words('Made-up words.') })
    await makePage(book, 'Beneath last', { parent: last.id })
    await publish(book, { approvedBy: 'An Example Approver', note: 'The first one.' })

    const node = (title: string, path: string, pages: unknown[] = [], summary = '') => ({
      title,
      slug: path.split('/').at(-1),
      summary,
      path: `/shelf/sample/${path}`,
      pages,
    })
    const { status, body } = await read('books/sample')
    expect(status).toBe(200)
    expect(body).toEqual({
      title: 'Sample',
      slug: 'sample',
      path: '/shelf/sample',
      category: 'policy',
      audience: 'staff',
      summary: 'What it says.',
      revision: 1,
      publishedAt: expect.any(String),
      approvedBy: 'An Example Approver',
      draft: false,
      pages: [
        node(
          'First',
          'first',
          [
            node('Middle', 'first/middle', [node('Deep', 'first/middle/deep')]),
            node('Alike A', 'first/alike-a'),
            node('Alike B', 'first/alike-b'),
          ],
          'Where it starts.',
        ),
        node('Last', 'last', [node('Beneath last', 'last/beneath-last')]),
      ],
      revisions: [
        {
          number: 1,
          publishedAt: body.publishedAt,
          approvedBy: 'An Example Approver',
          note: 'The first one.',
        },
      ],
    })
  })

  it('lists its revisions newest first', async () => {
    const { book, page } = await makePublished('Sample')
    await savePage(page.id, { summary: 'Changed.' })
    await publish(book, { note: 'The second one.' })

    const { body } = await read('books/sample')
    expect(body.revision).toBe(2)
    expect(body.revisions).toEqual([
      { number: 2, publishedAt: body.publishedAt, approvedBy: '', note: 'The second one.' },
      {
        number: 1,
        publishedAt: expect.any(String),
        approvedBy: 'An Example Approver',
        note: '',
      },
    ])
  })

  it('follows a change of audience at once, and of its slug at the next publication', async () => {
    const { book } = await makePublished('Sample')
    await saveBook(book.id, { audience: 'everyone', slug: 'renamed' })

    expect((await read('books/sample')).body).toMatchObject({
      audience: 'everyone',
      slug: 'sample',
    })
    expect(await read('books/renamed')).toEqual(NOT_FOUND)

    await publish(book)
    expect((await read('books/renamed')).body.slug).toBe('renamed')
    expect(await read('books/sample')).toEqual(NOT_FOUND)
  })

  it('answers 404 for an unknown book, a withdrawn one and one never published', async () => {
    const { book } = await makePublished('Withdrawn')
    await saveBook(book.id, { withdrawn: true })
    await makePage(await makeBook('Never published'), 'Opening')

    for (const slug of ['none', 'withdrawn', 'never-published', '%00'])
      expect(await read(`books/${slug}`), slug).toEqual(NOT_FOUND)

    await saveBook(book.id, { withdrawn: false })
    expect((await read('books/withdrawn')).status).toBe(200)
  })
})

describe('GET /api/library/pages', () => {
  /** One, with Two and Four beneath it and Three beneath Two; then Five. */
  async function makeNested() {
    const book = await makeBook('Sample', { category: 'handbook' })
    const one = await makePage(book, 'One', { summary: 'The first.', body: words('Words one.') })
    const two = await makePage(book, 'Two', { parent: one.id })
    const three = await makePage(book, 'Three', { parent: two.id })
    await makePage(book, 'Four', { parent: one.id, order: 1 })
    const five = await makePage(book, 'Five', { order: 1 })
    await publish(book)
    return { book, one, two, three, five }
  }

  const ONE = { title: 'One', path: '/shelf/sample/one' }
  const TWO = { title: 'Two', path: '/shelf/sample/one/two' }
  const THREE = { title: 'Three', path: '/shelf/sample/one/two/three' }
  const FOUR = { title: 'Four', path: '/shelf/sample/one/four' }
  const FIVE = { title: 'Five', path: '/shelf/sample/five' }

  it('gives a page, its book and its place in it', async () => {
    const { book } = await makeNested()
    await saveBook(book.id, { audience: 'everyone' })

    const { status, body } = await readPage(ONE.path)
    expect(status).toBe(200)
    expect(body).toEqual({
      ...ONE,
      slug: 'one',
      summary: 'The first.',
      book: {
        title: 'Sample',
        slug: 'sample',
        path: '/shelf/sample',
        category: 'handbook',
        audience: 'everyone',
      },
      ancestors: [],
      previous: null,
      next: TWO,
      body: words('Words one.'),
      revision: 1,
      publishedAt: expect.any(String),
      draft: false,
    })
  })

  it.each([
    [TWO, [ONE], ONE, THREE],
    [THREE, [ONE, TWO], TWO, FOUR],
    [FOUR, [ONE], THREE, FIVE],
    [FIVE, [], FOUR, null],
  ])('places $title among the others, depth first', async (page, ancestors, previous, next) => {
    await makeNested()
    expect((await readPage(page.path)).body).toMatchObject({
      ...page,
      ancestors,
      previous,
      next,
      body: null,
    })
  })

  it('takes the path in any case and with a slash at its end', async () => {
    await makeNested()
    for (const path of ['/SHELF/Sample/One/TWO', `${TWO.path}/`, '/Shelf/Sample/One/Two/'])
      expect((await readPage(path)).body.title, path).toBe('Two')
  })

  it('asks for a path', async () => {
    for (const query of ['pages', 'pages?path=', 'pages?preview=true'])
      expect(await read(query), query).toEqual({ status: 400, body: { error: 'Give a path' } })
  })

  it('answers 404 for a path no served book has a page at', async () => {
    await makeNested()
    const { book } = await makePublished('Withdrawn')
    await saveBook(book.id, { withdrawn: true })
    await makePage(await makeBook('Never published'), 'Opening')

    for (const path of [
      '/shelf/sample',
      '/shelf/sample/',
      '/shelf/sample/none',
      '/shelf/sampleone',
      'shelf/sample/one',
      '/',
      '%00',
      '/shelf/withdrawn/opening',
      '/shelf/never-published/opening',
    ])
      expect(await readPage(path), path).toEqual(NOT_FOUND)
  })

  it('keeps to the newest revision until the next one', async () => {
    const { book, three, five } = await makeNested()
    await makePage(book, 'Added')
    await payload.delete({ collection: 'book-pages', id: five.id })
    await savePage(three.id, { slug: 'moved' })

    expect(await readPage('/shelf/sample/added')).toEqual(NOT_FOUND)
    expect((await readPage(FIVE.path)).status).toBe(200)
    expect((await readPage(THREE.path)).status).toBe(200)
    expect(await readPage('/shelf/sample/one/two/moved')).toEqual(NOT_FOUND)

    await publish(book)
    expect((await readPage('/shelf/sample/added')).body.revision).toBe(2)
    expect(await readPage(FIVE.path)).toEqual(NOT_FOUND)
    expect(await readPage(THREE.path)).toEqual(NOT_FOUND)
  })

  it('finds both books’ pages when one took the address another was published at', async () => {
    const { book: moved } = await makePublished('Sample')
    await makePage(moved, 'Only the first')
    await publish(moved)
    await saveBook(moved.id, { path: '/shelf/elsewhere' })
    const taker = await makeBook('Taker', { path: '/shelf/sample' })
    await makePage(taker, 'Its own')
    await makePage(taker, 'Opening')
    await publish(taker)

    // Of two pages at one path, the one published last.
    expect((await readPage('/shelf/sample/opening')).body.book.title).toBe('Taker')
    expect((await readPage('/shelf/sample/its-own')).body.book.title).toBe('Taker')
    // A page only the other has is still served.
    expect((await readPage('/shelf/sample/only-the-first')).body.book?.title).toBe('Sample')
  })
})

describe('a page’s body', () => {
  /** What the published page "Reader" has in its one paragraph. */
  const served = async (query = '') =>
    (await readPage('/shelf/reader/reader', query)).body.body.root.children[0].children

  async function publishReader(...children: unknown[]) {
    const book = await makeBook('Reader')
    await makePage(book, 'Reader', { body: state([paragraph(children)]) })
    await publish(book)
    return book
  }

  it('has an upload as an image, and leaves out one since deleted', async () => {
    const kept = await upload(payload, await image(20, 10))
    const gone = await upload(payload, await image(20, 10))
    const rest = heading('h2', 'Made-up heading')
    const book = await makeBook('Reader')
    await makePage(book, 'Reader', {
      body: state([uploadNode(kept.id), uploadNode(gone.id), rest]),
    })
    await makePage(book, 'Only it', { body: state([uploadNode(gone.id)]) })
    await publish(book)
    await payload.delete({ collection: 'media', id: gone.id })

    const { body } = (await readPage('/shelf/reader/reader')).body
    expect(body.root.children).toEqual([
      {
        ...uploadNode(kept.id),
        value: { url: kept.url, alt: kept.alt, width: 20, height: 10, sizes: expect.any(Object) },
      },
      rest,
    ])
    expect((await readPage('/shelf/reader/only-it')).body.body).toBeNull()
  })

  it('links to a book’s page as that book’s newest revision has it', async () => {
    const { book, page } = await makePublished('Sample')
    await publishReader(linkTo('book-pages', page.id, 'Made-up words'))
    const doc = (path: string, title: string) => ({
      relationTo: 'book-pages',
      value: { path, title },
    })

    await savePage(page.id, { title: 'Renamed', slug: 'renamed' })
    for (const query of ['', '&preview=true']) {
      const [node] = await served(query)
      expect(node.fields.doc).toEqual(doc('/shelf/sample/opening', 'Opening'))
      expect(node.children).toEqual([text('Made-up words')])
    }

    await publish(book)
    for (const query of ['', '&preview=true'])
      expect((await served(query))[0].fields.doc).toEqual(doc('/shelf/sample/renamed', 'Renamed'))
  })

  it('links to a page deleted since, for as long as the newest revision has it', async () => {
    const { book, page } = await makePublished('Sample')
    await makePage(book, 'Another')
    await publishReader(linkTo('book-pages', page.id, 'Made-up words'))
    await payload.delete({ collection: 'book-pages', id: page.id })

    expect((await served())[0].fields.doc.value.path).toBe('/shelf/sample/opening')
    await publish(book)
    expect(await served()).toEqual([text('Made-up words')])
  })

  it('has the words alone of a link to a book’s page readers don’t have', async () => {
    const { book } = await makePublished('Sample')
    const added = await makePage(book, 'Added')
    const { book: withdrawn, page: inWithdrawn } = await makePublished('Withdrawn')
    await saveBook(withdrawn.id, { withdrawn: true })
    const unpublished = await makePage(await makeBook('Never published'), 'Opening')
    await publishReader(
      linkTo('book-pages', added.id, 'One'),
      linkTo('book-pages', inWithdrawn.id, 'Two'),
      linkTo('book-pages', unpublished.id, 'Three'),
    )

    for (const query of ['', '&preview=true'])
      expect(await served(query)).toEqual([text('One'), text('Two'), text('Three')])
  })

  it('links to an airport’s page as the pilots reads do', async () => {
    const airport = await makeAirport(payload, { faa: 'XX1' })
    const live = await makeAirportPage(payload, airport, { title: 'Live page' })
    const draft = await makeAirportPage(payload, airport, { title: 'Draft', _status: 'draft' })
    await publishReader(
      linkTo('airport-pages', live.id, 'One'),
      linkTo('airport-pages', draft.id, 'Two'),
    )

    const [first, second] = await served()
    expect(first.fields.doc).toEqual({
      relationTo: 'airport-pages',
      value: { path: '/pilots/xx1/live-page', title: 'Live page' },
    })
    expect(second).toEqual(text('Two'))
  })
})

describe('a preview', () => {
  const PREVIEW = '?preview=true'

  it('serves a book never published', async () => {
    const book = await makeBook('Sample')
    await makePage(book, 'Opening', { body: words('Made-up words.') })
    const unpublished = { draft: true, revision: null, publishedAt: null }

    expect((await read(`books/sample${PREVIEW}`)).body).toMatchObject({
      ...unpublished,
      title: 'Sample',
      approvedBy: '',
      pages: [{ title: 'Opening', path: '/shelf/sample/opening', pages: [] }],
      revisions: [],
    })
    expect((await readPage('/shelf/sample/opening', '&preview=true')).body).toMatchObject({
      ...unpublished,
      body: words('Made-up words.'),
    })
    for (const other of ['false', '1', '', 'true&preview=true'])
      expect(await read(`books/sample?preview=${other}`), other).toEqual(NOT_FOUND)
  })

  it('is the published book while nothing differs from it', async () => {
    await makePublished('Sample')
    expect(await read(`books/sample${PREVIEW}`)).toEqual(await read('books/sample'))
    expect(await readPage('/shelf/sample/opening', '&preview=true')).toEqual(
      await readPage('/shelf/sample/opening'),
    )
  })

  it('serves the working copy of a published book, and readers its revision', async () => {
    const { book, page } = await makePublished('Sample')
    const { publishedAt } = (await read('books/sample')).body
    await saveBook(book.id, { title: 'Reworded' })
    await savePage(page.id, { title: 'Reopening', body: words('New words.') })
    await makePage(book, 'Added', { order: 1 })
    const newest = { revision: 1, publishedAt }

    const preview = (await read(`books/sample${PREVIEW}`)).body
    expect(preview).toMatchObject({
      ...newest,
      title: 'Reworded',
      approvedBy: 'An Example Approver',
      draft: true,
      pages: [{ title: 'Reopening' }, { title: 'Added' }],
      revisions: [{ number: 1 }],
    })
    expect((await read('books/sample')).body).toMatchObject({
      ...newest,
      title: 'Sample',
      draft: false,
      pages: [{ title: 'Opening' }],
    })

    expect((await readPage('/shelf/sample/opening', '&preview=true')).body).toMatchObject({
      ...newest,
      title: 'Reopening',
      book: { title: 'Reworded' },
      next: { title: 'Added', path: '/shelf/sample/added' },
      body: words('New words.'),
      draft: true,
    })
    expect((await readPage('/shelf/sample/opening')).body).toMatchObject({
      ...newest,
      title: 'Opening',
      book: { title: 'Sample' },
      next: null,
      body: null,
      draft: false,
    })

    expect((await readPage('/shelf/sample/added', '&preview=true')).status).toBe(200)
    expect(await readPage('/shelf/sample/added')).toEqual(NOT_FOUND)
  })

  it('serves no withdrawn book, published or not', async () => {
    const { book } = await makePublished('Sample')
    await saveBook(book.id, { withdrawn: true })
    await makePage(await makeBook('Never published', { withdrawn: true }), 'Opening')

    for (const slug of ['sample', 'never-published']) {
      expect(await read(`books/${slug}${PREVIEW}`), slug).toEqual(NOT_FOUND)
      expect(await readPage(`/shelf/${slug}/opening`, '&preview=true'), slug).toEqual(NOT_FOUND)
    }
  })

  it('doesn’t change the list', async () => {
    await makePage(await makeBook('Never published'), 'Opening')
    expect(await titles(PREVIEW)).toEqual([])
  })
})
