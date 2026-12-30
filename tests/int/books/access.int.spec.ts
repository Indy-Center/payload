import { Forbidden, NotFound, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Book, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'

/** Who may do what with books (payload decision 0008). */

let payload: Payload
let named: User
let bookA: Book
let bookB: Book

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
    await remove(bookB.id, editor)
    expect(await titles(editor)).toEqual(['Example a'])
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
  })

  it('is refused when not signed in', async () => {
    expect(await forbidden(read(bookA.id))).toBe(NOT_ALLOWED)
  })
})
