import {
  createLocalReq,
  Forbidden,
  getAccessResults,
  handleEndpoints,
  isEntityHidden,
  NotFound,
  restoreVersionOperation,
  type Payload,
  type PayloadRequest,
  type Where,
} from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import config from '@/payload.config'
import type { AirportPage, Book, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { link, paragraph, state } from '../courseware/lexical'

/**
 * Books editors and the people a book names read published airport pages, to link to one from a
 * book's page. They change none, and the admin's Airport pages stay with those who edit them.
 */

let payload: Payload
let book: Book
let field: string
let other: string
/** Published, and published with a newer draft, on one airport; a draft alone; and one of another airport. */
let published: string
let redrafted: string
let draft: string
let elsewhere: string

const BOOK_CID = '9000001'
const AIRPORT_CID = '9000002'
const BOTH_CID = '9000003'

const accounts = {
  booksEditor: { roles: ['books:editor'] },
  namedOnBook: { cid: BOOK_CID },
  // Holds a CID that no airport lists, as most accounts do.
  booksEditorWithCid: { roles: ['books:editor'], cid: '9000004' },
  namedOnAirport: { cid: AIRPORT_CID },
  namedOnBoth: { cid: BOTH_CID },
  booksEditorOnAirport: { roles: ['books:editor'], cid: AIRPORT_CID },
  airportsEditor: { roles: ['airports:editor'] },
  airportsAndBooks: { roles: ['airports:editor', 'books:editor'] },
  admin: { roles: ['cms:admin'] },
  noRole: { cid: '9000005' },
  noCid: {},
} satisfies Record<string, Partial<User>>
type Who = keyof typeof accounts

const account = (who: Who): Promise<User> =>
  payload.create({
    collection: 'users',
    data: {
      email: `${who.toLowerCase()}@example.com`,
      password: 'example-password',
      ...accounts[who],
    },
  })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  const airport = async (faa: string) =>
    (
      await payload.create({
        collection: 'airports',
        data: { faa, editors: faa === 'XX1' ? [AIRPORT_CID, BOTH_CID] : [] } as never,
      })
    ).id
  field = await airport('XX1')
  other = await airport('XX2')
  book = await payload.create({
    collection: 'books',
    data: {
      title: 'Example Manual',
      category: 'guide',
      path: '/reference/example-manual',
      audience: 'staff',
      editors: [BOOK_CID, BOTH_CID],
    },
  })
  const page = async (title: string, on: string, _status: 'draft' | 'published') =>
    (
      await payload.create({
        collection: 'airport-pages',
        data: { airport: on, title, _status } as never,
        draft: _status === 'draft',
      })
    ).id
  const redraft = (id: string, title: string) =>
    payload.update({ collection: 'airport-pages', id, data: { title }, draft: true })
  published = await page('Live', field, 'published')
  redrafted = await page('Live with a draft', field, 'published')
  await redraft(redrafted, 'Unpublished words')
  draft = await page('Draft alone', field, 'draft')
  elsewhere = await page('Live elsewhere', other, 'published')
  await redraft(elsewhere, 'Unpublished words elsewhere')
})

const as = (user: User) => ({ user, overrideAccess: false })

const titles = async (user: User, draft?: boolean) =>
  (await payload.find({ collection: 'airport-pages', draft, sort: 'title', ...as(user) })).docs.map(
    ({ title }) => title,
  )

const read = (user: User, id: string, draft?: boolean): Promise<AirportPage> =>
  payload.findByID({ collection: 'airport-pages', id, draft, ...as(user) })

const linkers: Who[] = ['booksEditor', 'namedOnBook', 'booksEditorWithCid']

describe.each(linkers)('%s', (who) => {
  let user: User
  beforeEach(async () => {
    user = await account(who)
  })

  it.each([undefined, true])(
    'reads published pages as published, with draft %s',
    async (asDraft) => {
      expect(await titles(user, asDraft)).toEqual(['Live', 'Live elsewhere', 'Live with a draft'])
      expect((await read(user, published, asDraft)).title).toBe('Live')
      expect((await read(user, redrafted, asDraft)).title).toBe('Live with a draft')
      await expect(read(user, draft, asDraft)).rejects.toThrow(NotFound)
    },
  )

  it('finds nothing by the words of a draft', async () => {
    const { totalDocs } = await payload.find({
      collection: 'airport-pages',
      draft: true,
      where: { title: { like: 'Unpublished' } },
      ...as(user),
    })
    expect(totalDocs).toBe(0)
  })

  it('no longer reads a page once it is unpublished', async () => {
    await payload.update({
      collection: 'airport-pages',
      id: published,
      data: { _status: 'draft' },
    })
    expect(await titles(user, true)).toEqual(['Live elsewhere', 'Live with a draft'])
    await expect(read(user, published, true)).rejects.toThrow(NotFound)
  })

  it('reads no versions', async () => {
    await expect(
      payload.findVersions({ collection: 'airport-pages', ...as(user) }),
    ).rejects.toThrow(Forbidden)
    const { docs } = await payload.findVersions({ collection: 'airport-pages', limit: 1 })
    await expect(
      payload.findVersionByID({ collection: 'airport-pages', id: docs[0].id, ...as(user) }),
    ).rejects.toThrow(Forbidden)
  })

  it('makes, changes and deletes none', async () => {
    for (const asDraft of [false, true]) {
      await expect(
        payload.create({
          collection: 'airport-pages',
          data: { airport: field, title: 'New' } as never,
          draft: asDraft,
          ...as(user),
        }),
      ).rejects.toThrow(Forbidden)
      await expect(
        payload.update({
          collection: 'airport-pages',
          id: published,
          data: { title: 'Renamed' },
          draft: asDraft,
          ...as(user),
        }),
      ).rejects.toThrow(Forbidden)
    }
    await expect(
      payload.delete({ collection: 'airport-pages', id: published, ...as(user) }),
    ).rejects.toThrow(Forbidden)
  })

  it('reads no airport', async () => {
    await expect(payload.find({ collection: 'airports', ...as(user) })).rejects.toThrow(Forbidden)
    expect((await read(user, published)).airport).toBe(field)
  })

  it("is given a linked page's title when it is published, and its id alone when not", async () => {
    const linkTo = (value: string) =>
      state([
        paragraph([
          link(
            'made-up-link',
            { linkType: 'internal', newTab: false, doc: { relationTo: 'airport-pages', value } },
            'Made-up words',
          ),
        ]),
      ])
    const linked = async (id: string) => {
      const page = await payload.findByID({ collection: 'book-pages', id, depth: 1, ...as(user) })
      const [words] = (page.body?.root.children[0] as unknown as { children: unknown[] }).children
      return (words as { fields: { doc: { value: unknown } } }).fields.doc.value
    }
    const { id } = await payload.create({
      collection: 'book-pages',
      data: { book: book.id, title: 'Linking page', order: 0, body: linkTo(redrafted) } as never,
      ...as(user),
    })
    expect(await linked(id)).toMatchObject({ id: redrafted, title: 'Live with a draft' })

    await payload.update({
      collection: 'book-pages',
      id,
      data: { body: linkTo(draft) } as never,
      ...as(user),
    })
    expect(await linked(id)).toBe(draft)
  })
})

describe('someone named on a book and on an airport', () => {
  let user: User
  beforeEach(async () => {
    user = await account('namedOnBoth')
  })

  it("reads their airport's pages, drafts included, and the published pages of others", async () => {
    expect(await titles(user)).toEqual([
      'Draft alone',
      'Live',
      'Live elsewhere',
      'Live with a draft',
    ])
    expect((await read(user, redrafted, true)).title).toBe('Unpublished words')
    expect((await read(user, draft, true)).title).toBe('Draft alone')
    expect((await read(user, elsewhere, true)).title).toBe('Live elsewhere')
  })

  /** What a list with drafts gives, by page. */
  const newest = async (
    options: {
      where?: Where
      select?: { title: true }
      depth?: number
      includeLockStatus?: boolean
      req?: PayloadRequest
    } = {},
  ) => {
    const { docs, totalDocs } = await payload.find({
      ...options,
      collection: 'airport-pages',
      draft: true,
      ...as(user),
    })
    expect(totalDocs).toBe(docs.length)
    return Object.fromEntries((docs as AirportPage[]).map((doc) => [doc.id, doc]))
  }

  describe('in one list with drafts', () => {
    let draftElsewhere: string
    beforeEach(async () => {
      draftElsewhere = (
        await payload.create({
          collection: 'airport-pages',
          data: { airport: other, title: 'Draft alone elsewhere', _status: 'draft' } as never,
          draft: true,
        })
      ).id
    })

    it("is given their airport's pages as newest drafts, and others' as published", async () => {
      const pages = await newest()
      expect(Object.keys(pages).sort()).toEqual([published, redrafted, draft, elsewhere].sort())
      expect(pages[redrafted]).toMatchObject({ title: 'Unpublished words', _status: 'draft' })
      expect(pages[published]).toMatchObject({ title: 'Live', _status: 'published' })
      expect(pages[draft]).toMatchObject({ title: 'Draft alone', _status: 'draft' })
      // The whole of it is what a reader has.
      const live = await payload.findByID({ collection: 'airport-pages', id: elsewhere })
      expect(live.title).toBe('Live elsewhere')
      expect(pages[elsewhere]).toEqual({ ...live, airport: other })
      expect(pages).not.toHaveProperty(draftElsewhere)
    })

    it("is given the newest draft of their airport's page that was never published", async () => {
      await payload.update({
        collection: 'airport-pages',
        id: draft,
        data: { title: 'Draft alone, reworded' },
        draft: true,
      })
      expect((await newest())[draft].title).toBe('Draft alone, reworded')
    })

    it("finds every page by the words readers have, and one never published by its first save's", async () => {
      await payload.update({
        collection: 'airport-pages',
        id: draft,
        data: { title: 'Reworded' },
        draft: true,
      })
      const found = async (words: string) =>
        Object.keys(await newest({ where: { title: { like: words } } }))
      expect(await found('Unpublished')).toEqual([])
      expect((await found('Live')).sort()).toEqual([published, redrafted, elsewhere].sort())
      expect(await found('Draft alone')).toEqual([draft])
      expect(await found('Reworded')).toEqual([])
      // Each still comes with its newest words, in the place its stored ones give it.
      expect(await titles(user, true)).toEqual([
        'Reworded',
        'Live',
        'Live elsewhere',
        'Unpublished words',
      ])
    })

    it("finds their airport's unpublished page by what it held when it was unpublished", async () => {
      const save = (data: Partial<AirportPage>, draft: boolean) =>
        payload.update({ collection: 'airport-pages', id: published, data, draft })
      await save({ _status: 'draft' }, false)
      await save({ title: 'Reworded since' }, true)
      const pages = await newest({ where: { title: { equals: 'Live' } } })
      expect(Object.keys(pages)).toEqual([published])
      expect(pages[published]).toMatchObject({ title: 'Reworded since', _status: 'draft' })
      expect(await newest({ where: { title: { like: 'Reworded' } } })).toEqual({})
    })

    describe("tells nothing of another airport's draft", () => {
      const HIDDEN = {
        title: 'mongoose',
        slug: 'mongoose',
        summary: 'mongoose',
        order: 5,
      }
      /** The user's own new drafts, one on each side of each hidden value. */
      const PROBES = [
        { title: 'mongoor', slug: 'mongoor', summary: 'mongoor', order: 4 },
        { title: 'mongoot', slug: 'mongoot', summary: 'mongoot', order: 6 },
      ]
      const hide = (data: Partial<AirportPage>) =>
        payload.update({ collection: 'airport-pages', id: elsewhere, data, draft: true })

      /** Everything lists sorted this way tell of the pages: their order, and every page of it. */
      const told = async (sort: string) => {
        const lists = []
        for (const page of [1, 2, 3, 4, 5, 6, 7])
          lists.push(
            await payload.find({
              collection: 'airport-pages',
              draft: true,
              sort,
              limit: 1,
              page,
              ...as(user),
            }),
          )
        return lists
      }

      beforeEach(async () => {
        await payload.update({
          collection: 'airport-pages',
          id: elsewhere,
          data: { title: 'Live elsewhere', summary: 'An example', _status: 'published' },
        })
        await hide(HIDDEN)
        for (const probe of PROBES)
          await payload.create({
            collection: 'airport-pages',
            data: { airport: field, ...probe } as never,
            draft: true,
            ...as(user),
          })
      })

      it.each(['title', 'slug', 'summary', 'order'])(
        'by where it sorts among their own by %s',
        async (sort) => {
          const { docs } = await payload.find({
            collection: 'airport-pages',
            draft: true,
            sort,
            where: { or: [{ id: { equals: elsewhere } }, { title: { like: 'mongoo' } }] },
            ...as(user),
          })
          // Before both, as its published value is; its draft's is between them.
          expect(docs).toHaveLength(3)
          expect(docs[0].id).toBe(elsewhere)
        },
      )

      it.each(['title', 'slug', 'summary', 'order', 'path', 'updatedAt', '_status'])(
        'by any list sorted by %s, whatever the draft says',
        async (field) => {
          const before = [await told(field), await told(`-${field}`)]
          await hide({ title: 'aardvark', slug: 'aardvark', summary: 'aardvark', order: 0 })
          expect([await told(field), await told(`-${field}`)]).toEqual(before)
          await hide({ title: 'zebra', slug: 'zebra', summary: 'zebra', order: 9 })
          expect([await told(field), await told(`-${field}`)]).toEqual(before)
        },
      )

      it.each<[string, Where]>([
        ['title', { title: { equals: HIDDEN.title } }],
        ['part of the title', { title: { like: 'mongoos' } }],
        ['part of the title, by contains', { title: { contains: 'goos' } }],
        ['slug', { slug: { equals: HIDDEN.slug } }],
        ['part of the slug', { slug: { like: 'mongoos' } }],
        ['summary', { summary: { equals: HIDDEN.summary } }],
        ['part of the summary', { summary: { like: 'mongoos' } }],
        ['path', { path: { equals: '/pilots/xx2/mongoose' } }],
        ['part of the path', { path: { like: 'mongoos' } }],
        ['order', { order: { equals: HIDDEN.order } }],
        ['status', { slug: { equals: 'live-elsewhere' }, _status: { equals: 'draft' } }],
      ])('by a search on its %s, or the count of one', async (_, where) => {
        expect(await newest({ where })).toEqual({})
        const { totalDocs } = await payload.count({
          collection: 'airport-pages',
          where,
          ...as(user),
        })
        expect(totalDocs).toBe(0)
      })

      it('by a page never published, in any list or by its id', async () => {
        const searches: (Where | undefined)[] = [
          undefined,
          { id: { equals: draftElsewhere } },
          { airport: { equals: other } },
          { title: { like: 'elsewhere' } },
        ]
        for (const asDraft of [false, true]) {
          for (const where of searches) {
            const { docs } = await payload.find({
              collection: 'airport-pages',
              draft: asDraft,
              where,
              ...as(user),
            })
            expect(docs.map(({ id }) => id)).not.toContain(draftElsewhere)
          }
          await expect(read(user, draftElsewhere, asDraft)).rejects.toThrow(NotFound)
        }
      })
    })

    it("fills a link in a page with their own airport's draft, and another's as published", async () => {
      const linkTo = (value: string) =>
        paragraph([
          link(
            'made-up-link',
            { linkType: 'internal', newTab: false, doc: { relationTo: 'airport-pages', value } },
            'Made-up words',
          ),
        ])
      await payload.update({
        collection: 'airport-pages',
        id: draft,
        data: { body: state([linkTo(elsewhere), linkTo(redrafted)]) } as never,
        draft: true,
      })
      const { body } = (await newest({ depth: 1 }))[draft]
      const linked = (
        body?.root.children as unknown as {
          children: { fields: { doc: { value: AirportPage } } }[]
        }[]
      ).map(({ children }) => children[0].fields.doc.value.title)
      expect(linked).toEqual(['Live elsewhere', 'Unpublished words'])
    })

    it('is given only the fields asked for, as the link picker asks', async () => {
      const pages = await newest({ select: { title: true }, depth: 0 })
      expect(pages[elsewhere]).toEqual({ id: elsewhere, title: 'Live elsewhere' })
      expect(pages[redrafted]).toEqual({ id: redrafted, title: 'Unpublished words' })
    })

    it('is given every page once across the pages of a list', async () => {
      const seen: string[] = []
      for (const page of [1, 2, 3, 4]) {
        const { docs, totalDocs } = await payload.find({
          collection: 'airport-pages',
          draft: true,
          sort: 'title',
          limit: 1,
          page,
          ...as(user),
        })
        expect(totalDocs).toBe(4)
        seen.push(...docs.map(({ title }) => title))
      }
      expect(seen.sort()).toEqual(['Draft alone', 'Live', 'Live elsewhere', 'Unpublished words'])
    })

    it('is told whether each is being edited, as the admin asks', async () => {
      const pages = await newest({ includeLockStatus: true })
      expect(pages[redrafted]).toMatchObject({ _isLocked: false, _userEditing: null })
      expect(pages[elsewhere]).toMatchObject({ _isLocked: false, _userEditing: null })
    })

    it('lets one list of a request open nothing to the next', async () => {
      const req = await createLocalReq({ user }, payload)
      expect(await newest({ req })).toHaveProperty(elsewhere)
      expect(await newest({ req, where: { title: { like: 'Unpublished' } } })).toEqual({})
      // Nor does a list with drafts make one without them give any.
      const { docs } = await payload.find({ collection: 'airport-pages', req, ...as(user) })
      expect(docs.find(({ id }) => id === redrafted)?.title).toBe('Live with a draft')
    })
  })

  it("is given the newest drafts in a list of their airport's pages", async () => {
    const { docs } = await payload.find({
      collection: 'airport-pages',
      draft: true,
      where: { airport: { equals: field } },
      sort: 'title',
      ...as(user),
    })
    expect(docs.map(({ title }) => title)).toEqual(['Draft alone', 'Live', 'Unpublished words'])
  })

  it("reads versions of their airport's pages alone, and changes no other page", async () => {
    const { docs } = await payload.findVersions({
      collection: 'airport-pages',
      depth: 0,
      ...as(user),
    })
    expect(docs.map(({ parent, version }) => [parent, version.title]).sort()).toEqual(
      [
        [published, 'Live'],
        [redrafted, 'Live with a draft'],
        [redrafted, 'Unpublished words'],
        [draft, 'Draft alone'],
      ].sort(),
    )
    await expect(
      payload.update({
        collection: 'airport-pages',
        id: elsewhere,
        data: { title: 'Renamed' },
        draft: true,
        ...as(user),
      }),
    ).rejects.toThrow(Forbidden)
  })
})

/** A right to books adds a read of airport pages, and nothing to what a naming lets someone write. */
describe.each(['namedOnAirport', 'namedOnBoth', 'booksEditorOnAirport'] as const)(
  '%s writes the pages of their airport alone',
  (who) => {
    let user: User
    beforeEach(async () => {
      user = await account(who)
    })

    const all = async () =>
      (
        await payload.find({
          collection: 'airport-pages',
          draft: true,
          depth: 0,
          pagination: false,
          sort: 'id',
        })
      ).docs
    /** Refused, with every page left as it was. */
    const refused = async (write: () => Promise<unknown>) => {
      const before = await all()
      await expect(write()).rejects.toThrow(Forbidden)
      expect(await all()).toEqual(before)
    }
    const duplicate = (id: string, data: Partial<AirportPage>, draft?: boolean) =>
      payload.duplicate({
        collection: 'airport-pages',
        id,
        data: data as never,
        draft,
        depth: 0,
        ...as(user),
      })
    const create = (airport: string, draft?: boolean) =>
      payload.create({
        collection: 'airport-pages',
        data: { airport, title: 'New' } as never,
        draft,
        depth: 0,
        ...as(user),
      })
    const update = (id: string, data: Partial<AirportPage>, draft?: boolean) =>
      payload.update({ collection: 'airport-pages', id, data, draft, depth: 0, ...as(user) })

    it.each([undefined, true])(
      "makes none on another airport by duplicating that airport's, with draft %s",
      async (draft) => {
        await refused(() => duplicate(elsewhere, { slug: 'copy' }, draft))
        await refused(() => duplicate(elsewhere, { slug: 'copy', airport: other }, draft))
        await refused(() => duplicate(published, { slug: 'copy', airport: other }, draft))
      },
    )

    it.each([undefined, true])('makes none that names another airport, with draft %s', (draft) =>
      refused(() => create(other, draft)),
    )

    it("changes, unpublishes and deletes no other airport's", async () => {
      await refused(() => update(elsewhere, { title: 'Renamed' }))
      await refused(() => update(elsewhere, { title: 'Renamed' }, true))
      await refused(() => update(elsewhere, { _status: 'draft' }))
      await refused(() =>
        payload.delete({ collection: 'airport-pages', id: elsewhere, ...as(user) }),
      )
    })

    it("restores no version of another airport's", async () => {
      const { docs } = await payload.findVersions({
        collection: 'airport-pages',
        where: { parent: { equals: elsewhere } },
      })
      const req = await createLocalReq({ user }, payload)
      for (const { id } of docs)
        await refused(() =>
          restoreVersionOperation({
            collection: payload.collections['airport-pages'],
            id,
            draft: true,
            req,
          }),
        )
    })

    it('discards their airport\'s newer draft by "Revert to published", and no other\'s', async () => {
      const { token } = await payload.login({
        collection: 'users',
        data: { email: user.email, password: 'example-password' },
      })
      const revert = async (id: string) => {
        const published = await payload.findByID({ collection: 'airport-pages', id, depth: 0 })
        const { status } = await handleEndpoints({
          config,
          request: new Request(`http://localhost:3000/api/airport-pages/${id}`, {
            method: 'PATCH',
            headers: { Authorization: `JWT ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(published),
          }),
        })
        const newest = await payload.findByID({ collection: 'airport-pages', id, draft: true })
        return { status, title: newest.title }
      }
      expect(await revert(redrafted)).toEqual({ status: 200, title: 'Live with a draft' })
      const refusal = await revert(elsewhere)
      expect(refusal.title).toBe('Unpublished words elsewhere')
      expect(refusal.status).toBeGreaterThanOrEqual(400)
    })

    it("reaches their own drafts alone with a save of many, whatever others' it matches", async () => {
      const { docs, errors } = await payload.update({
        collection: 'airport-pages',
        where: { id: { in: [draft, elsewhere] } },
        data: { _status: 'draft', summary: 'Changed' },
        depth: 0,
        ...as(user),
      })
      expect(errors).toEqual([])
      expect(docs.map(({ id }) => id)).toEqual([draft])
      const { summary, _status } = await payload.findByID({
        collection: 'airport-pages',
        id: elsewhere,
      })
      expect([summary ?? null, _status]).toEqual([null, 'published'])
    })

    it("makes, duplicates and changes their airport's, as drafts, and deletes none", async () => {
      for (const asked of [
        create(field),
        duplicate(published, { slug: 'copy' }),
        duplicate(redrafted, { slug: 'second-copy', airport: field }),
        update(published, { title: 'Renamed' }),
      ])
        expect(await asked).toMatchObject({ airport: field, _status: 'draft' })
      await expect(update(published, { _status: 'draft' })).rejects.toThrow(
        'An airport editor publishes pages. Save it as a draft.',
      )
      await refused(() =>
        payload.delete({ collection: 'airport-pages', id: published, ...as(user) }),
      )
    })
  },
)

describe('those who read more already', () => {
  it.each(['airportsEditor', 'airportsAndBooks', 'admin'] as const)(
    '%s is given every page with its newest draft',
    async (who) => {
      expect(await titles(await account(who), true)).toEqual([
        'Draft alone',
        'Live',
        'Unpublished words',
        'Unpublished words elsewhere',
      ])
    },
  )

  it("an airport's named editor is given that airport's alone, with their newest drafts", async () => {
    expect(await titles(await account('namedOnAirport'), true)).toEqual([
      'Draft alone',
      'Live',
      'Unpublished words',
    ])
  })
})

it.each(['noRole', 'noCid'] as const)('%s is refused', async (who) => {
  const user = await account(who)
  await expect(titles(user)).rejects.toThrow(Forbidden)
  await expect(read(user, published)).rejects.toThrow(Forbidden)
})

describe('Airport pages in the admin', () => {
  it.each([
    ['booksEditor', false],
    ['namedOnBook', false],
    ['booksEditorWithCid', false],
    ['namedOnAirport', true],
    ['namedOnBoth', true],
    ['airportsEditor', true],
    ['airportsAndBooks', true],
    ['admin', true],
  ] as [Who, boolean][])('to %s, shown: %s', async (who, shown) => {
    const req = await createLocalReq({ user: await account(who) }, payload)
    // As every page of the admin does before it asks what to show.
    await getAccessResults({ req })
    const { hidden } = payload.collections['airport-pages'].config.admin
    expect(isEntityHidden({ hidden, user: req.user! })).toBe(!shown)
  })
})
