import { handleEndpoints, type Payload, type UIField } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readPageTree, type TreePage } from '@/books/page-tree'
import { Books } from '@/collections/books/Books'
import config from '@/payload.config'
import type { Book, BookPage, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'

/** The tree of pages on a book's form (payload decision 0008): how it nests, and to whom. */

let payload: Payload
let book: Book
let other: Book
let editor: User
let named: User

const PASSWORD = 'example-password'

const account = (email: string, data: Partial<User>): Promise<User> =>
  payload.create({ collection: 'users', data: { email, password: PASSWORD, ...data } })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  const create = (title: string, path: string, editors: string[] = []) =>
    payload.create({
      collection: 'books',
      data: { title, category: 'guide', path, audience: 'staff', editors },
    })
  book = await create('Example Manual', '/reference/example-manual', ['9000001'])
  other = await create('Made-up Rules', '/rules/made-up')
  editor = await account('editor@example.com', { roles: ['books:editor'] })
  named = await account('named@example.com', { cid: '9000001' })
})

const page = (title: string, data: Partial<BookPage> = {}): Promise<BookPage> =>
  payload.create({
    collection: 'book-pages',
    data: { book: book.id, title, order: 0, ...data },
    depth: 0,
  })

/** The tree as the form reads it, over the REST API as this person. */
async function read(user: User, of: Book = book) {
  const { token } = await payload.login({
    collection: 'users',
    data: { email: user.email, password: PASSWORD },
  })
  return readPageTree(async (path) => {
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api${path}`, {
        headers: { Authorization: `JWT ${token}` },
      }),
    })
    const body = await response.json()
    if (response.ok) return { ok: true, body }
    return { ok: false, messages: [body.errors[0].message], errors: [], unreachable: false }
  }, of.id)
}

/** Each page's title, two spaces further in at each level. */
const lines = (pages: TreePage[], indent = ''): string[] =>
  pages.flatMap(({ title, beneath }) => [`${indent}${title}`, ...lines(beneath, `${indent}  `)])

async function tree(user: User, of?: Book) {
  const answer = await read(user, of)
  if ('refused' in answer) throw new Error(answer.refused)
  return lines(answer.pages)
}

describe("the tree of a book's pages", () => {
  it('nests each page under its parent, by order and then title at each level', async () => {
    const last = await page('Alpha', { order: 2 })
    const first = await page('Zulu', { order: 1 })
    await page('Mike', { order: 1 })
    const middle = await page('Second beneath', { parent: first.id, order: 5 })
    await page('First beneath', { parent: first.id, order: 4 })
    await page('Deepest', { parent: middle.id })
    await page('Beneath the last', { parent: last.id })

    expect(await tree(editor)).toEqual([
      'Mike',
      'Zulu',
      '  First beneath',
      '  Second beneath',
      '    Deepest',
      'Alpha',
      '  Beneath the last',
    ])
  })

  it('holds every page, however many', async () => {
    for (let n = 1; n <= 12; n++) await page(`Page ${n}`)
    expect(await tree(editor)).toHaveLength(12)
  })

  it("leaves out other books' pages, and is empty with none", async () => {
    await page('Elsewhere', { book: other.id })
    expect(await tree(editor)).toEqual([])
    expect(await tree(editor, other)).toEqual(['Elsewhere'])
  })

  it("is read by the book's named editor", async () => {
    await page('Beneath', { parent: (await page('Example')).id })
    await page('Elsewhere', { book: other.id })
    expect(await tree(named)).toEqual(['Example', '  Beneath'])
    expect(await tree(named, other)).toEqual([])
  })

  it('is refused to anyone who has no book', async () => {
    const routing = await account('routing@example.com', { roles: ['routing:editor'] })
    expect(await read(routing)).toEqual({
      refused: 'You are not allowed to perform this action.',
    })
  })
})

describe('the part of the form that holds it', () => {
  it('is there once the book is saved', () => {
    const field = Books.fields.find((each) => 'name' in each && each.name === 'pages') as UIField
    const shown = (operation: 'create' | 'update') =>
      field.admin!.condition!(
        {},
        {},
        {
          user: editor as never,
          operation,
          blockData: {},
          path: ['pages'],
        },
      )
    expect(shown('update')).toBe(true)
    expect(shown('create')).toBe(false)
  })
})
