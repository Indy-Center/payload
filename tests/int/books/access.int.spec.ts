import { Forbidden, NotFound, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Book, BookPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/** Who may do what with books and their pages (payload decision 0008). */

let payload: Payload
let named: User
let bookA: Book
let bookB: Book
let pageA: BookPage
let pageB: BookPage

const CID = '9000001'
const NOT_ALLOWED = 'You are not allowed to perform this action.'

const account = (email: string, data: Partial<User> = {}): Promise<User> =>
  payload.create({
    collection: 'users',
    data: { email, password: 'example-password', ...data },
  })

const book = (name: string, editors: string[] = []) => ({
  title: `Example ${name}`,
  category: 'guide' as const,
  path: `/reference/${name}`,
  audience: 'staff' as const,
  editors,
})

const as = (user?: User) => ({ user, overrideAccess: false })

const titles = async (user: User) =>
  (await payload.find({ collection: 'books', sort: 'title', ...as(user) })).docs.map(
    ({ title }) => title,
  )
const read = (id: string, user?: User) => payload.findByID({ collection: 'books', id, ...as(user) })
const create = (user?: User) =>
  payload.create({ collection: 'books', data: book('new'), ...as(user) })
const update = (id: string, data: Partial<Book>, user?: User) =>
  payload.update({ collection: 'books', id, data, ...as(user) })
const remove = (id: string, user?: User) => payload.delete({ collection: 'books', id, ...as(user) })

const pages = {
  titles: async (user?: User) =>
    (await payload.find({ collection: 'book-pages', sort: 'title', ...as(user) })).docs.map(
      ({ title }) => title,
    ),
  read: (id: string, user?: User) =>
    payload.findByID({ collection: 'book-pages', id, ...as(user) }),
  create: (book: string, user?: User, data: Partial<BookPage> = {}) =>
    payload.create({
      collection: 'book-pages',
      data: { book, title: 'New page', order: 0, ...data },
      ...as(user),
    }),
  update: (id: string, data: Partial<BookPage>, user?: User) =>
    payload.update({ collection: 'book-pages', id, data, ...as(user) }),
  remove: (id: string, user?: User) =>
    payload.delete({ collection: 'book-pages', id, ...as(user) }),
}

async function forbidden(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Forbidden) return error.message
    throw error
  }
  throw new Error('Expected the request to be refused')
}

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  named = await account('named@example.com', { cid: CID })
  bookA = await payload.create({ collection: 'books', data: book('a', ['9000009', CID]) })
  // Its editor's CID only starts with the named editor's.
  bookB = await payload.create({ collection: 'books', data: book('b', [`${CID}0`]) })
  const page = (title: string, { id }: Book) =>
    payload.create({ collection: 'book-pages', data: { book: id, title, order: 0 } })
  pageA = await page('Page of a', bookA)
  pageB = await page('Page of b', bookB)
})

describe.each(['books:editor', 'cms:admin'] as const)('%s', (role) => {
  it('reads, makes, changes and deletes every book', async () => {
    const editor = await account('editor@example.com', { roles: [role] })
    expect(await titles(editor)).toEqual(['Example a', 'Example b'])
    const made = await create(editor)
    const saved = await update(
      bookB.id,
      { title: 'Renamed', path: '/reference/renamed', editors: [CID], audience: 'everyone' },
      editor,
    )
    expect(saved).toMatchObject({
      title: 'Renamed',
      path: '/reference/renamed',
      editors: [CID],
      audience: 'everyone',
    })
    await remove(made.id, editor)
    await pages.remove(pageB.id, editor)
    await remove(bookB.id, editor)
    expect(await titles(editor)).toEqual(['Example a'])
  })

  it('reads, makes, changes and deletes every page', async () => {
    const editor = await account('editor@example.com', { roles: [role] })
    expect(await pages.titles(editor)).toEqual(['Page of a', 'Page of b'])
    const made = await pages.create(bookB.id, editor, { parent: pageB.id })
    expect((await pages.update(made.id, { title: 'Renamed' }, editor)).title).toBe('Renamed')
    await pages.remove(made.id, editor)
    await pages.remove(pageA.id, editor)
    expect(await pages.titles(editor)).toEqual(['Page of b'])
  })
})

describe("a book's named editor", () => {
  it('reads that book and no other', async () => {
    expect(await titles(named)).toEqual(['Example a'])
    expect((await read(bookA.id, named)).title).toBe('Example a')
    await expect(read(bookB.id, named)).rejects.toThrow(NotFound)
  })

  it('changes neither its fields nor its editors', async () => {
    expect(await forbidden(update(bookA.id, { title: 'Renamed' }, named))).toBe(NOT_ALLOWED)
    expect(await forbidden(update(bookA.id, { editors: [CID] }, named))).toBe(NOT_ALLOWED)
  })

  it('makes and deletes none', async () => {
    expect(await forbidden(create(named))).toBe(NOT_ALLOWED)
    expect(await forbidden(remove(bookA.id, named))).toBe(NOT_ALLOWED)
  })

  it('reads, makes, changes and deletes its pages', async () => {
    expect(await pages.titles(named)).toEqual(['Page of a'])
    const made = await pages.create(bookA.id, named, { parent: pageA.id })
    expect(made.path).toBe('/reference/a/page-of-a/new-page')
    expect((await pages.update(made.id, { title: 'Renamed' }, named)).title).toBe('Renamed')
    await pages.remove(made.id, named)
    expect(await pages.titles(named)).toEqual(['Page of a'])
  })

  it("reaches no page of another book, and doesn't move or nest one across", async () => {
    await expect(pages.read(pageB.id, named)).rejects.toThrow(NotFound)
    expect(await forbidden(pages.create(bookB.id, named))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.update(pageB.id, { title: 'Renamed' }, named))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.remove(pageB.id, named))).toBe(NOT_ALLOWED)
    expect(await invalid(pages.update(pageA.id, { book: bookB.id }, named))).toEqual([
      'A page stays in its book. Make a new page in the other book.',
    ])
    expect(await invalid(pages.create(bookA.id, named, { parent: pageB.id }))).toEqual([
      "A page's parent is in the same book.",
    ])
  })
})

describe('anyone else', () => {
  it.each([
    ['routing:editor', { roles: ['routing:editor'] }],
    ['airports:editor', { roles: ['airports:editor'] }],
    ['an account no book names', { cid: '9000002' }],
    ['an account without a CID', {}],
  ] as [string, Partial<User>][])('is refused: %s', async (_, data) => {
    const user = await account('someone@example.com', data)
    expect(await forbidden(titles(user))).toBe(NOT_ALLOWED)
    expect(await forbidden(read(bookA.id, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(create(user))).toBe(NOT_ALLOWED)
    expect(await forbidden(update(bookA.id, { title: 'Renamed' }, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(remove(bookA.id, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.titles(user))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.read(pageA.id, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.create(bookA.id, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.update(pageA.id, { title: 'Renamed' }, user))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.remove(pageA.id, user))).toBe(NOT_ALLOWED)
  })

  it('is refused when not signed in', async () => {
    expect(await forbidden(read(bookA.id))).toBe(NOT_ALLOWED)
    expect(await forbidden(pages.read(pageA.id))).toBe(NOT_ALLOWED)
  })
})
