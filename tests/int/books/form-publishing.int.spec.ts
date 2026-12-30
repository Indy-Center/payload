import { handleEndpoints, type Payload, type UIField } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { formDate, readPublishing, statusLine } from '@/books/form-publishing'
import { Books } from '@/collections/books/Books'
import config from '@/payload.config'
import type { Book, User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/** What a book's form says about its publishing (payload decision 0008): in words, and to whom. */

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
  const create = async (title: string, path: string, editors: string[] = []) => {
    const made = await payload.create({
      collection: 'books',
      data: { title, category: 'guide', path, audience: 'staff', editors },
    })
    await payload.create({
      collection: 'book-pages',
      data: { book: made.id, title: 'Example page', order: 0 },
    })
    return made
  }
  book = await create('Example Guide', '/reference/example-guide', ['9000001'])
  other = await create('Made-up Guide', '/reference/made-up-guide')
  editor = await account('editor@example.com', { roles: ['books:editor'] })
  named = await account('named@example.com', { cid: '9000001' })
})

const publish = async (body: object, of: Book = book) => {
  const { status } = await callEndpoint(payload, `/library/books/${of.id}/publish`, {
    method: 'post',
    user: editor,
    body,
  })
  expect(status).toBe(200)
}

const rename = (title: string) =>
  payload.update({ collection: 'books', id: book.id, data: { title } })

/** What the form reads, over the REST API as this person, and the paths it asked. */
async function read(user: User, of: Book = book) {
  const { token } = await payload.login({
    collection: 'users',
    data: { email: user.email, password: PASSWORD },
  })
  const answered: unknown[] = []
  const publishing = await readPublishing(async (path) => {
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api${path}`, {
        headers: { Authorization: `JWT ${token}` },
      }),
    })
    const body = await response.json()
    answered.push(body)
    if (response.ok) return { ok: true, body }
    return { ok: false, messages: [body.errors[0].message], errors: [], unreachable: false }
  }, of.id)
  return { publishing, answered }
}

describe('the status line', () => {
  const publishedAt = '2026-12-29T18:30:00.000Z'

  it('says a book has never been published, whether or not it has a page', () => {
    const never = { revision: null, publishedAt: null }
    expect(statusLine({ ...never, changed: false })).toBe('Not published')
    expect(statusLine({ ...never, changed: true })).toBe('Not published')
  })

  it('gives the newest revision and its date', () => {
    expect(statusLine({ revision: 3, publishedAt, changed: false })).toBe(
      'Revision 3, published 29 December 2026',
    )
  })

  it('adds that there are unpublished changes', () => {
    expect(statusLine({ revision: 3, publishedAt, changed: true })).toBe(
      'Revision 3, published 29 December 2026, with unpublished changes',
    )
  })

  it('dates by UTC, as the rest of the admin does', () => {
    expect(formDate('2026-12-31T23:59:00.000Z')).toBe('31 December 2026')
    expect(formDate('2027-01-01T00:01:00.000Z')).toBe('1 January 2027')
  })
})

describe("what a book's form reads", () => {
  it('is the status and the revisions, newest first, without what each revision holds', async () => {
    await publish({ approvedBy: 'A made-up director', note: 'The first one.' })
    await rename('Example Guide, reworded')
    await publish({})
    await publish({}, other)

    const { publishing, answered } = await read(editor)
    const today = formDate(new Date().toISOString())
    expect(publishing).toEqual({
      line: `Revision 2, published ${today}`,
      revisions: [
        { id: expect.any(String), number: 2, date: today, approvedBy: null, note: null },
        {
          id: expect.any(String),
          number: 1,
          date: today,
          approvedBy: 'A made-up director',
          note: 'The first one.',
        },
      ],
    })
    expect(JSON.stringify(answered)).not.toContain('"document"')
  })

  it('follows a change to the book', async () => {
    await publish({})
    await rename('Example Guide, reworded')
    const { publishing } = await read(editor)
    expect(publishing).toMatchObject({ line: expect.stringMatching(/, with unpublished changes$/) })
  })

  it('has no revisions before the first', async () => {
    const { publishing } = await read(editor)
    expect(publishing).toEqual({ line: 'Not published', revisions: [] })
  })

  it("is the same for the book's named editor, and refused for another book", async () => {
    await publish({ note: 'The first one.' })
    expect((await read(named)).publishing).toEqual((await read(editor)).publishing)
    expect((await read(named, other)).publishing).toEqual({
      refused: 'You are not allowed to perform this action.',
    })
  })
})

describe('the part of the form that holds it', () => {
  it('is there once the book is saved', () => {
    const field = Books.fields.find(
      (each) => 'name' in each && each.name === 'publishing',
    ) as UIField
    const shown = (operation: 'create' | 'update') =>
      field.admin!.condition!(
        {},
        {},
        { user: editor as never, operation, blockData: {}, path: ['publishing'] },
      )
    expect(shown('update')).toBe(true)
    expect(shown('create')).toBe(false)
  })
})
