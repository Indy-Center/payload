import { APIError, createLocalReq, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Book, BookPage } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/** A book's pages: how they nest, their paths, and what can't be deleted (payload decision 0008). */

let payload: Payload
let book: Book
let other: Book

const ADDRESS = '/reference/example-manual'
const STAYS = 'A page stays in its book. Make a new page in the other book.'
const TAKEN = ['Another page here already has that slug.']
/** Payload's own message, for a path another page has. */
const PATH_TAKEN = 'The following field is invalid: path'
const SAME_BOOK = ["A page's parent is in the same book."]
const UNDER_ITSELF = ["A page can't sit under itself."]

const createBook = (title: string, path: string): Promise<Book> =>
  payload.create({
    collection: 'books',
    data: { title, category: 'guide', path, audience: 'staff' },
  })

const create = (data: Record<string, unknown> = {}): Promise<BookPage> =>
  payload.create({
    collection: 'book-pages',
    data: { book: book.id, title: 'Example Page', ...data } as never,
    depth: 0,
  })

const save = (id: string, data: Record<string, unknown>): Promise<BookPage> =>
  payload.update({ collection: 'book-pages', id, data: data as never, depth: 0 })

const saveBook = (id: string, data: Partial<Book>) =>
  payload.update({ collection: 'books', id, data })

const pathOf = async (id: string) =>
  (await payload.findByID({ collection: 'book-pages', id, depth: 0 })).path

const pathsOf = (...pages: BookPage[]) => Promise.all(pages.map(({ id }) => pathOf(id)))

/** A page, one under it, one under that, and one at the bottom. */
async function chain() {
  const one = await create({ title: 'One' })
  const two = await create({ title: 'Two', parent: one.id })
  const three = await create({ title: 'Three', parent: two.id })
  const four = await create({ title: 'Four', parent: three.id })
  return { one, two, three, four }
}

/** Starts `second` once `first` has been made but not committed, then commits it. */
async function during<T>(
  first: (req: { transactionID: string }) => Promise<unknown>,
  second: () => Promise<T>,
): Promise<T> {
  const transactionID = String(await payload.db.beginTransaction())
  await first({ transactionID })
  const result = second()
  // Long enough for a save that doesn't wait to have read what the first is replacing.
  await Promise.race([result.catch(() => undefined), new Promise((done) => setTimeout(done, 500))])
  await payload.db.commitTransaction(transactionID)
  return result
}

/** The message of a delete that is refused. */
async function refused(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof APIError && error.status === 400) return error.message
    throw error
  }
  throw new Error('Expected the delete to be refused')
}

const removePage = (id: string) => payload.delete({ collection: 'book-pages', id })
const removeBook = (id: string) => payload.delete({ collection: 'books', id })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  book = await createBook('Example Manual', ADDRESS)
  other = await createBook('Made-up Rules', '/rules/made-up')
})

describe("a book page's fields", () => {
  it('start at the top level, in order 0, with a slug made from the title', async () => {
    const page = await create({ title: 'Example Page & Café' })
    expect(page).toMatchObject({ slug: 'example-page-cafe', order: 0, book: book.id })
    expect(page.parent ?? null).toBeNull()
  })

  it('have no drafts and no versions', async () => {
    expect(await create()).not.toHaveProperty('_status')
    expect(payload.collections['book-pages'].config.versions).toBeFalsy()
  })

  it.each(['title', 'book'])('require the %s', async (field) => {
    expect(await invalid(create({ slug: 'example', [field]: null }))).toEqual([
      'This field is required.',
    ])
  })

  it('take whole numbers alone as the order', async () => {
    expect((await create({ order: 3 })).order).toBe(3)
    expect(await invalid(create({ title: 'Another', order: 1.5 }))).toEqual(['Use a whole number.'])
  })

  it('refuse another book once saved', async () => {
    const { id } = await create()
    expect(await invalid(save(id, { book: other.id }))).toEqual([STAYS])
    expect((await save(id, { book: book.id, title: 'Renamed' })).title).toBe('Renamed')
  })
})

describe("a book page's slug", () => {
  it('is refused twice at the top level, typed or made from the title', async () => {
    await create({ title: 'Shared' })
    expect(await invalid(create({ title: 'Shared' }))).toEqual(TAKEN)
    expect(await invalid(create({ slug: 'shared' }))).toEqual(TAKEN)
    const page = await create()
    expect(await invalid(save(page.id, { slug: 'shared' }))).toEqual(TAKEN)
  })

  it('is refused twice under one parent, and allowed under two, or in two books', async () => {
    const one = await create({ title: 'One' })
    const two = await create({ title: 'Two' })
    await create({ title: 'Shared' })
    await create({ title: 'Shared', parent: one.id })
    expect((await create({ title: 'Shared', parent: two.id })).path).toBe(`${ADDRESS}/two/shared`)
    expect(await invalid(create({ title: 'Shared', parent: one.id }))).toEqual(TAKEN)
    expect((await create({ title: 'Shared', book: other.id })).path).toBe('/rules/made-up/shared')
  })

  it('is refused when a move takes the page beside one that has it', async () => {
    const one = await create({ title: 'One' })
    const under = await create({ title: 'Shared', parent: one.id })
    const top = await create({ title: 'Shared' })
    expect(await invalid(save(top.id, { parent: one.id }))).toEqual(TAKEN)
    expect(await invalid(save(under.id, { parent: null }))).toEqual(TAKEN)
    expect(await pathsOf(under, top)).toEqual([`${ADDRESS}/one/shared`, `${ADDRESS}/shared`])
  })

  it('is never given to two pages by one save of both', async () => {
    const pages = [await create({ title: 'One' }), await create({ title: 'Two' })]
    const ids = pages.map(({ id }) => id)
    const { docs, errors } = await payload.update({
      collection: 'book-pages',
      where: { id: { in: ids } },
      data: { slug: 'shared' },
    })
    expect(docs).toEqual([])
    // One is refused for its path, and that undoes the other. Either may be the one.
    expect(errors.map(({ id }) => id).sort()).toEqual(ids.sort())
    expect(errors.filter(({ message }) => message === PATH_TAKEN)).toHaveLength(1)
    expect(await pathsOf(...pages)).toEqual([`${ADDRESS}/one`, `${ADDRESS}/two`])
  })
})

describe("a book page's parent", () => {
  it('is refused from another book', async () => {
    const elsewhere = await create({ book: other.id })
    expect(await invalid(create({ parent: elsewhere.id }))).toEqual(SAME_BOOK)
    const page = await create()
    expect(await invalid(save(page.id, { parent: elsewhere.id }))).toEqual(SAME_BOOK)
  })

  it('is refused when it is the page itself or one beneath it, at any depth', async () => {
    const { one, two, four } = await chain()
    for (const parent of [one, two, four])
      expect(await invalid(save(one.id, { parent: parent.id }))).toEqual(UNDER_ITSELF)
    expect(await pathOf(four.id)).toBe(`${ADDRESS}/one/two/three/four`)
  })

  it('is held to it when two pages are moved under each other at once', async () => {
    const one = await create({ title: 'One' })
    const two = await create({ title: 'Two' })
    const second = await during(
      (req) =>
        payload.update({ collection: 'book-pages', id: one.id, data: { parent: two.id }, req }),
      () => invalid(save(two.id, { parent: one.id })),
    )
    expect(second).toEqual(UNDER_ITSELF)
  })
})

// After a refused save the form checks its fields again, without what was stored, and a check that
// passes clears the refusal's message.
it('the check a form makes after a refused save refuses the same', async () => {
  const one = await create({ title: 'One' })
  const two = await create({ title: 'Two', parent: one.id })
  const elsewhere = await create({ book: other.id })
  const req = await createLocalReq({}, payload)
  const check = (name: 'book' | 'parent' | 'slug', data: Record<string, unknown>) => {
    const { flattenedFields } = payload.collections['book-pages'].config
    const field = flattenedFields.find((each) => each.name === name) as unknown as {
      validate: (value: unknown, options: unknown) => Promise<string | true>
    }
    const saved = { book: book.id, title: 'One', slug: 'one', ...data }
    return field.validate(saved[name as keyof typeof saved], {
      ...field,
      collectionSlug: 'book-pages',
      data: saved,
      event: 'onChange',
      id: one.id,
      operation: 'update',
      req,
    })
  }
  expect(await check('book', { book: other.id })).toBe(STAYS)
  expect(await check('book', {})).toBe(true)
  expect([await check('parent', { parent: elsewhere.id })]).toEqual(SAME_BOOK)
  expect([await check('parent', { parent: two.id })]).toEqual(UNDER_ITSELF)
  await create({ title: 'Taken' })
  expect([await check('slug', { slug: 'taken' })]).toEqual(TAKEN)
  expect(await check('slug', {})).toBe(true)
})

describe("a book page's path", () => {
  it("is the book's address, then each slug from the top level down", async () => {
    const { one, two, three } = await chain()
    expect([one.path, two.path, three.path]).toEqual([
      '/reference/example-manual/one',
      '/reference/example-manual/one/two',
      '/reference/example-manual/one/two/three',
    ])
  })

  it('is never what was sent', async () => {
    const page = await create({ path: '/typed' })
    expect(page.path).toBe(`${ADDRESS}/example-page`)
    expect((await save(page.id, { path: '/typed' })).path).toBe(`${ADDRESS}/example-page`)
  })

  it('follows a new slug, on every page beneath and no other', async () => {
    const { one, two, three, four } = await chain()
    const beside = await create({ title: 'One more' })
    await save(one.id, { slug: 'first' })
    expect(await pathsOf(one, two, three, four, beside)).toEqual([
      `${ADDRESS}/first`,
      `${ADDRESS}/first/two`,
      `${ADDRESS}/first/two/three`,
      `${ADDRESS}/first/two/three/four`,
      `${ADDRESS}/one-more`,
    ])
  })

  it('follows a move of a page in the middle, with those beneath it', async () => {
    const { one, two, three, four } = await chain()
    const target = await create({ title: 'Target' })
    expect((await save(two.id, { parent: target.id })).path).toBe(`${ADDRESS}/target/two`)
    expect(await pathsOf(one, three, four)).toEqual([
      `${ADDRESS}/one`,
      `${ADDRESS}/target/two/three`,
      `${ADDRESS}/target/two/three/four`,
    ])
    await save(two.id, { parent: null })
    expect(await pathsOf(two, three, four)).toEqual([
      `${ADDRESS}/two`,
      `${ADDRESS}/two/three`,
      `${ADDRESS}/two/three/four`,
    ])
  })

  it("follows the book's address, in that book alone", async () => {
    const { one, four } = await chain()
    const elsewhere = await create({ book: other.id })
    await saveBook(book.id, { path: '/moved' })
    expect(await pathsOf(one, four, elsewhere)).toEqual([
      '/moved/one',
      '/moved/one/two/three/four',
      '/rules/made-up/example-page',
    ])
  })

  it('follows an address that gives one page the path another had', async () => {
    const outer = await create({ title: 'Part' })
    const inner = await create({ title: 'Part', parent: outer.id })
    await saveBook(book.id, { path: `${ADDRESS}/part` })
    expect(await pathsOf(outer, inner)).toEqual([
      `${ADDRESS}/part/part`,
      `${ADDRESS}/part/part/part`,
    ])
  })

  it('follows one save of a page and the page under it', async () => {
    const { one, two, three } = await chain()
    await payload.update({
      collection: 'book-pages',
      where: { id: { in: [one.id, two.id] } },
      data: { slug: 'same' },
    })
    expect(await pathsOf(one, two, three)).toEqual([
      `${ADDRESS}/same`,
      `${ADDRESS}/same/same`,
      `${ADDRESS}/same/same/three`,
    ])
  })

  it('follows a rename that isn’t finished when a page beneath is added', async () => {
    const one = await create({ title: 'One' })
    const added = await during(
      (req) =>
        payload.update({ collection: 'book-pages', id: one.id, data: { slug: 'first' }, req }),
      () => create({ title: 'Added', parent: one.id }),
    )
    expect(await pathOf(added.id)).toBe(`${ADDRESS}/first/added`)
  })

  it('leaves when the pages beneath were last saved', async () => {
    const { one, four } = await chain()
    await save(one.id, { slug: 'first' })
    const after = await payload.findByID({ collection: 'book-pages', id: four.id })
    expect(after.updatedAt).toBe(four.updatedAt)
  })

  it('is put back with the save that changed it', async () => {
    const { one, four } = await chain()
    const undone = async (change: (req: { transactionID: string }) => Promise<unknown>) => {
      const transactionID = String(await payload.db.beginTransaction())
      await change({ transactionID })
      await payload.db.rollbackTransaction(transactionID)
      expect(await pathOf(four.id)).toBe(`${ADDRESS}/one/two/three/four`)
    }
    await undone((req) =>
      payload.update({ collection: 'book-pages', id: one.id, data: { slug: 'first' }, req }),
    )
    await undone((req) =>
      payload.update({ collection: 'books', id: book.id, data: { path: '/moved' }, req }),
    )
  })
})

describe('deleting', () => {
  it('a page is refused while pages sit directly beneath it', async () => {
    const { one, two, three, four } = await chain()
    const second = await create({ title: 'Second', parent: one.id })
    expect(await refused(removePage(one.id))).toBe(
      'One has 2 pages beneath it. Delete or move them first.',
    )
    await removePage(second.id)
    await save(two.id, { parent: null })
    await removePage(one.id)
    for (const page of [four, three, two]) await removePage(page.id)
    expect((await payload.count({ collection: 'book-pages' })).totalDocs).toBe(0)
  })

  it('a book is refused while it has pages, counted at every depth', async () => {
    const { one, two, three, four } = await chain()
    await create({ book: other.id })
    expect(await refused(removeBook(book.id))).toBe(
      'Example Manual has 4 pages. Delete them first.',
    )
    for (const page of [four, three, two, one]) await removePage(page.id)
    await removeBook(book.id)
    expect((await payload.find({ collection: 'books' })).docs.map(({ id }) => id)).toEqual([
      other.id,
    ])
  })
})
