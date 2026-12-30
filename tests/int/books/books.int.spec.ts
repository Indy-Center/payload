import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Book } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/** A book's own fields and where its address may be (payload decision 0008). */

let payload: Payload

const EXAMPLE = {
  title: 'Example Manual',
  category: 'guide',
  path: '/reference/example-manual',
}
const OTHER = { title: 'Made-up Rules', category: 'policy', path: '/rules/made-up' }

const create = (data: Record<string, unknown> = {}): Promise<Book> =>
  payload.create({ collection: 'books', data: { ...EXAMPLE, ...data } as never })

const save = (id: string, data: Record<string, unknown>): Promise<Book> =>
  payload.update({ collection: 'books', id, data: data as never })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

describe("a book's fields", () => {
  it('start as a staff book, served, with a slug made from the title', async () => {
    const book = await create({ title: 'Example Manual & Café' })
    expect(book).toMatchObject({
      slug: 'example-manual-cafe',
      audience: 'staff',
      withdrawn: false,
    })
  })

  it('keep the slug that was typed', async () => {
    const book = await create({ slug: 'my-example' })
    expect(book.slug).toBe('my-example')
    expect((await save(book.id, { title: 'Renamed Manual' })).slug).toBe('my-example')
  })

  it.each(['Example', 'an example', 'example/one'])('refuse the slug "%s"', async (slug) => {
    expect(await invalid(create({ slug }))).toEqual([
      'Use lower-case letters, digits and hyphens, such as practice-areas.',
    ])
  })

  it('refuse a slug emptied on a saved book', async () => {
    const { id } = await create()
    expect(await invalid(save(id, { slug: '' }))).toEqual([
      'Use lower-case letters, digits and hyphens, such as practice-areas.',
    ])
  })

  it("refuse another book's slug, typed or made from the title", async () => {
    await create()
    const taken = ['Another book already has that slug.']
    expect(await invalid(create({ ...OTHER, slug: 'example-manual' }))).toEqual(taken)
    expect(await invalid(create({ ...OTHER, title: EXAMPLE.title }))).toEqual(taken)
    const other = await create(OTHER)
    expect(await invalid(save(other.id, { slug: 'example-manual' }))).toEqual(taken)
  })

  it.each(['title', 'category', 'path', 'audience'])('require the %s', async (field) => {
    expect(await invalid(create({ slug: 'example', [field]: null }))).toEqual([
      'This field is required.',
    ])
  })

  it('take a summary of 300 characters and no more', async () => {
    expect((await create({ summary: 'a'.repeat(300) })).summary).toHaveLength(300)
    expect(await invalid(create({ ...OTHER, summary: 'a'.repeat(301) }))).toEqual([
      'Keep the summary to 300 characters.',
    ])
  })

  it('take editors as CIDs of digits only', async () => {
    expect((await create({ editors: ['9000001', '9000002'] })).editors).toEqual([
      '9000001',
      '9000002',
    ])
    expect(await invalid(create({ ...OTHER, editors: ['9000001', '900000A'] }))).toEqual([
      'A CID is digits only.',
    ])
  })
})

describe("a book's address", () => {
  it.each(['/example', '/reference/example-2', '/a/b/c/d'])('may be %s', async (path) => {
    expect((await create({ path })).path).toBe(path)
  })

  it.each([
    'reference/example',
    '/Reference/example',
    '/reference/example/',
    '/reference//example',
    '/reference/an example',
    '/',
  ])('is refused as "%s"', async (path) => {
    expect(await invalid(create({ path }))).toEqual(['An address looks like /docs/atc-handbook.'])
  })

  it.each(['/pilots', '/pilots/example'])(
    'is refused as %s, which is for airports',
    async (path) => {
      expect(await invalid(create({ path }))).toEqual([
        'Addresses under /pilots belong to airports.',
      ])
    },
  )

  it('may start with the same letters as the airports’ part', async () => {
    expect((await create({ path: '/pilots-example' })).path).toBe('/pilots-example')
  })

  const OVERLAPS =
    "Example Manual is at /reference/example-manual. One book's address can't sit inside another's."

  it.each([
    ['equal to', '/reference/example-manual'],
    ['under', '/reference/example-manual/part/one'],
    ['above', '/reference'],
  ])("is refused %s another book's", async (_, path) => {
    await create()
    expect(await invalid(create({ ...OTHER, path }))).toEqual([OVERLAPS])
    const other = await create(OTHER)
    expect(await invalid(save(other.id, { path }))).toEqual([OVERLAPS])
  })

  it("is refused inside a withdrawn book's", async () => {
    await create({ withdrawn: true })
    expect(await invalid(create({ ...OTHER, path: `${EXAMPLE.path}/part` }))).toEqual([OVERLAPS])
  })

  it.each(['/reference/example-manual-2', '/reference/example', '/reference/other'])(
    "may be %s beside another book's: whole segments are compared",
    async (path) => {
      await create()
      expect((await create({ ...OTHER, path })).path).toBe(path)
    },
  )

  it('can move inside the one the book had, and be saved unchanged', async () => {
    const { id } = await create()
    expect((await save(id, { path: EXAMPLE.path, title: 'Renamed Manual' })).path).toBe(
      EXAMPLE.path,
    )
    const inside = `${EXAMPLE.path}/moved`
    expect((await save(id, { path: inside })).path).toBe(inside)
  })
})
