import { APIError, Forbidden, handleEndpoints, NotFound, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import config from '@/payload.config'
import type { Book, BookPage, User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { link, paragraph, state, text } from '../courseware/lexical'
import { image, removeUploads, upload } from '../partners/helpers'

/** Publishing a book as a whole, and the revisions that keeps (payload decision 0008). */

let payload: Payload
let book: Book
let editor: User
let named: User

const PASSWORD = 'example-password'
const NAMED_CID = '9000001'
const NOT_ALLOWED = 'You are not allowed to perform this action.'
const NO_RECORD = '00000000-0000-7000-8000-000000000000'

const account = (email: string, data: Partial<User>): Promise<User> =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, ...data } })

const createBook = (data: Partial<Book> = {}): Promise<Book> =>
  payload.create({
    collection: 'books',
    data: {
      title: 'Example Manual',
      category: 'handbook',
      path: '/reference/example-manual',
      audience: 'staff',
      ...data,
    },
  })

const saveBook = (data: Partial<Book>) => payload.update({ collection: 'books', id: book.id, data })

const page = (title: string, data: Record<string, unknown> = {}): Promise<BookPage> =>
  payload.create({
    collection: 'book-pages',
    data: { book: book.id, title, order: 0, ...data } as never,
    depth: 0,
  })

const savePage = (id: string, data: Partial<BookPage>) =>
  payload.update({ collection: 'book-pages', id, data })

const publish = (user: User | undefined, body: unknown = {}, id: string = book.id) =>
  callEndpoint(payload, `/library/books/${id}/publish`, { method: 'post', user, body })

const status = (user: User | undefined, id: string = book.id) =>
  callEndpoint(payload, `/library/books/${id}/status`, { user })

const refusal = (code: number, message: string) => ({
  status: code,
  body: { errors: [{ message }] },
})

/** A book's revisions, newest first. */
const revisions = async (id: string = book.id) =>
  (
    await payload.find({
      collection: 'book-revisions',
      where: { book: { equals: id } },
      sort: '-number',
      depth: 0,
    })
  ).docs

const body = (words: string) => state([paragraph([text(words)])])

async function forbidden(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Forbidden) return error.message
    throw error
  }
  throw new Error('Expected the request to be refused')
}

/** The message of a delete that is refused. */
async function refusedDelete(id: string): Promise<string> {
  try {
    await payload.delete({ collection: 'books', id })
  } catch (error) {
    if (error instanceof APIError && error.status === 400) return error.message
    throw error
  }
  throw new Error('Expected the delete to be refused')
}

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  book = await createBook({ summary: 'What the example says.', editors: [NAMED_CID] })
  editor = await account('editor@example.com', { roles: ['books:editor'] })
  named = await account('named@example.com', { cid: NAMED_CID })
})

describe('publishing a book', () => {
  it('keeps the book and every page as they are, bodies as stored', async () => {
    const media = await upload(payload, await image(10, 10))
    const one = await page('One', { summary: 'The first.', order: 2 })
    const two = await page('Two', { parent: one.id, body: body('Second words') })
    const linking = state([
      paragraph([
        link(
          'made-up-link',
          {
            linkType: 'internal',
            newTab: false,
            doc: { relationTo: 'book-pages', value: one.id },
          },
          'Made-up words',
        ),
      ]),
      {
        type: 'upload',
        version: 3,
        format: '',
        id: 'made-up-upload',
        relationTo: 'media',
        value: media.id,
        fields: null,
      },
    ])
    const three = await page('Three', { parent: two.id, body: linking })
    const before = Date.now()

    expect(
      await publish(editor, { approvedBy: 'An Example Approver', note: 'The first one.' }),
    ).toEqual({ status: 200, body: { number: 1 } })

    const [revision, ...others] = await revisions()
    expect(others).toEqual([])
    expect(revision).toMatchObject({
      book: book.id,
      number: 1,
      publishedBy: editor.id,
      approvedBy: 'An Example Approver',
      note: 'The first one.',
    })
    const publishedAt = Date.parse(revision.publishedAt)
    expect(publishedAt).toBeGreaterThanOrEqual(before)
    expect(publishedAt).toBeLessThanOrEqual(Date.now())
    const at = '/reference/example-manual'
    expect(revision.document).toEqual({
      title: 'Example Manual',
      slug: 'example-manual',
      category: 'handbook',
      path: at,
      summary: 'What the example says.',
      // By order, then title.
      pages: [
        {
          id: three.id,
          title: 'Three',
          slug: 'three',
          summary: '',
          path: `${at}/one/two/three`,
          parent: two.id,
          order: 0,
          body: linking,
        },
        {
          id: two.id,
          title: 'Two',
          slug: 'two',
          summary: '',
          path: `${at}/one/two`,
          parent: one.id,
          order: 0,
          body: body('Second words'),
        },
        {
          id: one.id,
          title: 'One',
          slug: 'one',
          summary: 'The first.',
          path: `${at}/one`,
          parent: null,
          order: 2,
          body: null,
        },
      ],
    })
    await removeUploads(payload)
  })

  it('numbers the next revision one more, and leaves the one before', async () => {
    const one = await page('One')
    await publish(editor, { note: 'First' })
    const [first] = await revisions()
    await savePage(one.id, { title: 'One, reworded' })

    expect(await publish(editor)).toEqual({ status: 200, body: { number: 2 } })
    const [second, kept] = await revisions()
    expect(second).toMatchObject({ number: 2, document: { pages: [{ title: 'One, reworded' }] } })
    expect(second.approvedBy ?? null).toBeNull()
    expect(second.note ?? null).toBeNull()
    expect(kept).toEqual(first)
  })

  it("starts each book's numbers at 1, with that book's pages alone", async () => {
    await page('One')
    await publish(editor)
    const other = await createBook({ title: 'Made-up Guide', path: '/reference/made-up' })
    await page('Elsewhere', { book: other.id })

    expect((await publish(editor, {}, other.id)).body).toEqual({ number: 1 })
    expect(await revisions(other.id)).toMatchObject([
      { document: { pages: [{ title: 'Elsewhere' }] } },
    ])
  })

  it('is open to the CMS admin', async () => {
    await page('One')
    const admin = await account('admin@example.com', { roles: ['cms:admin'] })
    expect((await publish(admin)).body).toEqual({ number: 1 })
  })

  it('answers a signed-in request over HTTP, as does the status', async () => {
    await page('One')
    const { token } = await payload.login({
      collection: 'users',
      data: { email: editor.email, password: PASSWORD },
    })
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await handleEndpoints({
        config,
        request: new Request(`http://localhost:3000/api/library/books/${book.id}${path}`, {
          method,
          headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      })
      return { status: response.status, body: await response.json() }
    }
    expect(await call('POST', '/publish', { note: 'Sent as JSON' })).toEqual({
      status: 200,
      body: { number: 1 },
    })
    expect(await revisions()).toMatchObject([{ note: 'Sent as JSON' }])
    expect((await call('GET', '/status')).body).toMatchObject({ revision: 1, changed: false })
  })
})

describe('publishing is refused', () => {
  const EDITORS_ONLY = refusal(403, 'A books editor publishes a book.')

  it('to anyone but a books editor, before anything else is said of the book', async () => {
    const routing = await account('routing@example.com', { roles: ['routing:editor'] })
    await saveBook({ withdrawn: true })
    expect(await publish(named)).toEqual(EDITORS_ONLY)
    expect(await publish(routing)).toEqual(EDITORS_ONLY)
    expect(await publish(routing, {}, NO_RECORD)).toEqual(EDITORS_ONLY)
    expect(await revisions()).toEqual([])
  })

  it("when nobody is signed in, the library's token included", async () => {
    await page('One')
    expect((await publish(undefined)).status).toBe(401)
    expect((await status(undefined)).status).toBe(401)
    expect(await revisions()).toEqual([])
  })

  it('for a withdrawn book, whatever else is wrong with it', async () => {
    await saveBook({ withdrawn: true, category: 'policy' })
    const withdrawn = refusal(400, 'This book is withdrawn. Clear Withdrawn first.')
    expect(await publish(editor)).toEqual(withdrawn)
    await page('One')
    expect(await publish(editor, { approvedBy: 'An Example Approver' })).toEqual(withdrawn)
  })

  it('for a book with no pages, before asking who approved it', async () => {
    await saveBook({ category: 'policy' })
    expect(await publish(editor)).toEqual(refusal(400, 'Add a page before publishing.'))
  })

  it('for a policy with nobody named as approving it, and for no other category', async () => {
    await page('One')
    await saveBook({ category: 'policy' })
    const unapproved = refusal(400, 'Say who approved this policy.')
    for (const sent of [{}, { approvedBy: '' }, { approvedBy: '  ' }, { approvedBy: 7 }])
      expect(await publish(editor, sent)).toEqual(unapproved)
    expect((await publish(editor, { approvedBy: 'An Example Approver' })).status).toBe(200)
    // Before it says that nothing has changed.
    expect(await publish(editor)).toEqual(unapproved)

    for (const category of ['handbook', 'staff-handbook', 'guide'] as const) {
      await saveBook({ category })
      expect((await publish(editor)).status).toBe(200)
    }
  })

  it('when nothing has changed since the newest revision', async () => {
    const one = await page('One', { body: body('Words') })
    await publish(editor)
    // Saved again as it was, which moves only when it was last saved.
    await savePage(one.id, { title: 'One' })
    expect(await publish(editor, { note: 'Again' })).toEqual(
      refusal(400, 'Nothing has changed since revision 1.'),
    )
    await savePage(one.id, { title: 'Two' })
    await publish(editor)
    await savePage(one.id, { title: 'One' })
    // As revision 1 was, but not as the newest is.
    expect((await publish(editor)).body).toEqual({ number: 3 })
    expect(await publish(editor)).toEqual(refusal(400, 'Nothing has changed since revision 3.'))
  })

  it('for words that are too long, keeping nothing', async () => {
    await page('One')
    for (const [field, most] of [
      ['approvedBy', 200],
      ['note', 500],
    ] as const) {
      const answer = await publish(editor, { [field]: 'x'.repeat(most + 1) })
      expect(answer).toEqual(
        refusal(400, `This value must be shorter than the max length of ${most} characters.`),
      )
    }
    expect(await revisions()).toEqual([])
    const sent = { approvedBy: 'x'.repeat(200), note: 'x'.repeat(500) }
    expect((await publish(editor, sent)).status).toBe(200)
  })

  it('for a book that is not there', async () => {
    for (const id of [NO_RECORD, 'nonsense']) {
      expect((await publish(editor, {}, id)).status).toBe(404)
      expect((await status(editor, id)).status).toBe(404)
    }
  })
})

describe('two at the same moment', () => {
  /** Starts `second` once `first` is made but not committed, then commits it. */
  async function during<T>(
    first: (req: { transactionID: string }) => Promise<unknown>,
    second: () => Promise<T>,
  ): Promise<T> {
    const transactionID = String(await payload.db.beginTransaction())
    await first({ transactionID })
    const result = second()
    // Long enough for a publication that doesn't wait to have read what the first replaces.
    await Promise.race([
      result.catch(() => undefined),
      new Promise((done) => setTimeout(done, 500)),
    ])
    await payload.db.commitTransaction(transactionID)
    return result
  }

  it('publications: one is made, and the others find nothing changed', async () => {
    await page('One')
    const together = [1, 2, 3, 4]
    // So that each has a database connection open: opening them would put the four in turn.
    await Promise.all(together.map(() => status(editor)))
    const answers = await Promise.all(together.map(() => publish(editor)))
    expect(answers.filter(({ status }) => status === 200)).toEqual([
      { status: 200, body: { number: 1 } },
    ])
    expect(answers.filter(({ status }) => status !== 200)).toEqual(
      Array(3).fill(refusal(400, 'Nothing has changed since revision 1.')),
    )
    expect(await revisions()).toHaveLength(1)
  })

  it("a page's save and a publication: the publication waits, and has it", async () => {
    const one = await page('One')
    const answer = await during(
      (req) =>
        payload.update({ collection: 'book-pages', id: one.id, data: { title: 'Two' }, req }),
      () => publish(editor),
    )
    expect(answer.body).toEqual({ number: 1 })
    expect(await revisions()).toMatchObject([{ document: { pages: [{ title: 'Two' }] } }])
  })

  it('withdrawing and a publication: the publication waits, and is refused', async () => {
    await page('One')
    const answer = await during(
      (req) => payload.update({ collection: 'books', id: book.id, data: { withdrawn: true }, req }),
      () => publish(editor),
    )
    expect(answer).toEqual(refusal(400, 'This book is withdrawn. Clear Withdrawn first.'))
  })

  it('never gives two revisions of a book one number, however they are written', async () => {
    await page('One')
    await publish(editor)
    const [{ id: _id, ...first }] = await revisions()
    // What the database's own refusal becomes: the path is the index's columns.
    await expect(
      payload.create({ collection: 'book-revisions', data: first as never }),
    ).rejects.toMatchObject({
      data: { errors: [{ message: 'Value must be unique', path: 'book_id, number' }] },
    })
    expect(await revisions()).toHaveLength(1)
  })
})

describe('after a publication', () => {
  let one: BookPage
  let two: BookPage
  let three: BookPage

  beforeEach(async () => {
    one = await page('One')
    two = await page('Two', { parent: one.id })
    three = await page('Three', { parent: two.id })
    await publish(editor)
  })

  const changed = async () => (await status(editor)).body.changed

  it.each<[string, () => Promise<unknown>]>([
    ['a page edited', () => savePage(three.id, { body: body('New words') as never })],
    ['a page moved', () => savePage(three.id, { parent: one.id })],
    ['a page put in another order', () => savePage(three.id, { order: 5 })],
    ['a page renamed', () => savePage(one.id, { slug: 'renamed' })],
    ['a page deleted', () => payload.delete({ collection: 'book-pages', id: three.id })],
    ['a page added', () => page('Four')],
    ["the book's title", () => saveBook({ title: 'Another Example' })],
    ["the book's address", () => saveBook({ path: '/reference/elsewhere' })],
  ])('%s leaves the revision as it was and counts as a change', async (_, change) => {
    const before = await revisions()
    expect(await changed()).toBe(false)
    await change()
    expect(await revisions()).toEqual(before)
    expect(await changed()).toBe(true)
  })

  it('a change of audience or editors is not one', async () => {
    const before = await revisions()
    await saveBook({ audience: 'everyone' })
    await saveBook({ editors: ['9000002'] })
    expect(await changed()).toBe(false)
    expect(await revisions()).toEqual(before)
  })

  it('withdrawing the book and clearing it change no revision', async () => {
    const before = await revisions()
    const as = { user: editor, overrideAccess: false }
    for (const withdrawn of [true, false]) {
      const saved = await payload.update({
        collection: 'books',
        id: book.id,
        data: { withdrawn },
        ...as,
      })
      expect(saved.withdrawn).toBe(withdrawn)
      expect(await revisions()).toEqual(before)
      expect(await changed()).toBe(false)
    }
  })

  it('the book is kept, with pages or without', async () => {
    const PUBLISHED = 'Example Manual has been published. Withdraw it instead.'
    expect(await refusedDelete(book.id)).toBe(PUBLISHED)
    for (const { id } of [three, two, one]) await payload.delete({ collection: 'book-pages', id })
    expect(await refusedDelete(book.id)).toBe(PUBLISHED)
    expect(await revisions()).toHaveLength(1)
  })

  it('a book never published is deleted once it has no pages', async () => {
    const other = await createBook({ title: 'Made-up Guide', path: '/reference/made-up' })
    const only = await page('Elsewhere', { book: other.id })
    expect(await refusedDelete(other.id)).toBe('Made-up Guide has 1 pages. Delete them first.')
    await payload.delete({ collection: 'book-pages', id: only.id })
    await payload.delete({ collection: 'books', id: other.id })
    expect((await payload.count({ collection: 'books' })).totalDocs).toBe(1)
  })
})

describe("a book's status", () => {
  it('says whether it was published, when, and whether it changed since', async () => {
    const never = { revision: null, publishedAt: null }
    expect(await status(editor)).toEqual({ status: 200, body: { ...never, changed: false } })
    const one = await page('One')
    expect((await status(editor)).body).toEqual({ ...never, changed: true })

    await publish(editor)
    const [first] = await revisions()
    const published = { revision: 1, publishedAt: first.publishedAt }
    expect((await status(editor)).body).toEqual({ ...published, changed: false })
    await savePage(one.id, { title: 'Two' })
    expect((await status(editor)).body).toEqual({ ...published, changed: true })
    await publish(editor)
    expect((await status(editor)).body).toMatchObject({ revision: 2, changed: false })
  })

  it('is for those who may read the book', async () => {
    const other = await createBook({ title: 'Made-up Guide', path: '/reference/made-up' })
    const routing = await account('routing@example.com', { roles: ['routing:editor'] })
    expect((await status(named)).status).toBe(200)
    expect(await status(named, other.id)).toEqual(refusal(403, NOT_ALLOWED))
    expect(await status(routing)).toEqual(refusal(403, NOT_ALLOWED))
  })
})

describe('a revision', () => {
  const as = (user?: User) => ({ user, overrideAccess: false })
  let id: string

  beforeEach(async () => {
    await page('One')
    await publish(editor)
    id = (await revisions())[0].id
  })

  const read = (user?: User) =>
    payload.findByID({ collection: 'book-revisions', id, depth: 0, ...as(user) })

  it("is read by books editors and the book's named editors", async () => {
    const admin = await account('admin@example.com', { roles: ['cms:admin'] })
    for (const user of [editor, admin, named]) expect((await read(user)).number).toBe(1)
  })

  it('is read by nobody else', async () => {
    const elsewhere = await account('elsewhere@example.com', { cid: '9000002' })
    const routing = await account('routing@example.com', { roles: ['routing:editor'] })
    expect(await forbidden(read(elsewhere))).toBe(NOT_ALLOWED)
    expect(await forbidden(read(routing))).toBe(NOT_ALLOWED)
    expect(await forbidden(read())).toBe(NOT_ALLOWED)
    await createBook({
      title: 'Made-up Guide',
      path: '/reference/made-up',
      editors: ['9000002'],
    })
    await expect(read(elsewhere)).rejects.toThrow(NotFound)
    const { docs } = await payload.find({ collection: 'book-revisions', ...as(elsewhere) })
    expect(docs).toEqual([])
  })

  it('is written, changed and deleted by nobody', async () => {
    const admin = await account('admin@example.com', { roles: ['cms:admin'] })
    const before = await revisions()
    for (const user of [admin, editor, named]) {
      const data = { book: book.id, number: 2, publishedAt: new Date().toISOString(), document: {} }
      const collection = 'book-revisions'
      expect(await forbidden(payload.create({ collection, data, ...as(user) }))).toBe(NOT_ALLOWED)
      expect(
        await forbidden(payload.update({ collection, id, data: { note: 'Mine' }, ...as(user) })),
      ).toBe(NOT_ALLOWED)
      expect(await forbidden(payload.delete({ collection, id, ...as(user) }))).toBe(NOT_ALLOWED)
    }
    expect(await revisions()).toEqual(before)
  })
})
