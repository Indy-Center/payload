import { isDeepStrictEqual } from 'node:util'
import type { PayloadRequest } from 'payload'
import { hasText } from '@/has-text'
import { fillBody } from '@/pilots/body'
import type { Book, BookPage, BookPageNode, BookSummary, LibraryBooks, PagePlace } from './document'
import { newestRevisions, type NewestRevision } from './newest-revisions'
import {
  buildRevisionDocument,
  type RevisionDocument,
  type RevisionPage,
} from './revision-document'

/**
 * The library's reads of books, in the shapes `document.ts` promises (payload decision 0008). The
 * token is the whole check, so every read here goes past access and decides itself what the library
 * gets.
 */

/** In the order the list has them. */
const CATEGORIES: BookSummary['category'][] = ['policy', 'handbook', 'staff-handbook', 'guide']
const AUDIENCES: BookSummary['audience'][] = ['everyone', 'staff']

/** A request that can't be answered as it was made: a 400. */
export class BadRead extends Error {}

const summaryOf = (
  { title, slug, path, category, summary }: Omit<RevisionDocument, 'pages'>,
  audience: BookSummary['audience'],
  newest: NewestRevision | undefined,
): BookSummary => ({
  title,
  slug,
  path,
  category,
  audience,
  summary,
  revision: newest?.number ?? null,
  publishedAt: newest?.publishedAt ?? null,
  approvedBy: newest?.approvedBy ?? '',
})

/** The value the query narrows to, if it has one. */
function narrowedTo<T extends string>(req: PayloadRequest, name: string, allowed: T[]) {
  const value = req.query?.[name]
  if (value === undefined) return undefined
  if (!allowed.includes(value as T)) throw new BadRead(`Unknown ${name}`)
  return value as T
}

export async function buildBooks(req: PayloadRequest): Promise<LibraryBooks> {
  const category = narrowedTo(req, 'category', CATEGORIES)
  const audience = narrowedTo(req, 'audience', AUDIENCES)
  const books = (await newestRevisions(req))
    .filter((book) => !category || book.category === category)
    .filter((book) => !audience || book.audience === audience)
    .sort(
      (a, b) =>
        CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
        a.title.localeCompare(b.title, 'en'),
    )
  return { books: books.map((book) => summaryOf(book, book.audience, book)) }
}

/** A book with every page and body, as a revision has it or as the working copy is. */
type Loaded = { id: string; summary: BookSummary; pages: RevisionPage[]; draft: boolean }

async function revisionDocument(req: PayloadRequest, id: string): Promise<RevisionDocument> {
  const { document } = await req.payload.findByID({
    collection: 'book-revisions',
    id,
    select: { document: true },
    depth: 0,
    overrideAccess: true,
    req,
  })
  return document as unknown as RevisionDocument
}

/** The working copies of these books that aren't withdrawn, published or not. */
async function loadWorkingCopies(
  req: PayloadRequest,
  wanted: (book: { slug: string; path: string }) => boolean,
): Promise<Loaded[]> {
  const { docs } = await req.payload.find({
    collection: 'books',
    select: { slug: true, path: true, audience: true, withdrawn: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  // The slug is never empty: a save fills it from the title.
  const books = docs.filter((book) => !book.withdrawn && wanted({ ...book, slug: book.slug! }))
  if (books.length === 0) return []
  const published = await newestRevisions(req)
  const loaded = await Promise.all(
    books.map(async ({ id, audience }) => {
      const document = await buildRevisionDocument(req, id)
      if (!document) return []
      const newest = published.find(({ book }) => book === id)
      const draft = !newest || !isDeepStrictEqual(await revisionDocument(req, newest.id), document)
      return { id, summary: summaryOf(document, audience, newest), pages: document.pages, draft }
    }),
  )
  return loaded.flat()
}

/**
 * The books `wanted` picks by slug or address: as readers have them, or in a preview as they are
 * now. Among readers' there can be two, the one published last first: a book that has been given
 * another address or slug is served at its old one until it is published again, and a new book may
 * have taken that meanwhile.
 */
async function loadBooks(
  req: PayloadRequest,
  wanted: (book: { slug: string; path: string }) => boolean,
): Promise<Loaded[]> {
  if (req.query?.preview === 'true') return loadWorkingCopies(req, wanted)
  return Promise.all(
    (await newestRevisions(req)).filter(wanted).map(async (newest) => ({
      id: newest.book,
      summary: summaryOf(newest, newest.audience, newest),
      pages: (await revisionDocument(req, newest.id)).pages,
      draft: false,
    })),
  )
}

/** The pages under one, or at the top level, in order: a document's pages are, for each parent. */
const beneath = (pages: RevisionPage[], parent: string | null) =>
  pages.filter((page) => page.parent === parent)

const treeOf = (pages: RevisionPage[], parent: string | null = null): BookPageNode[] =>
  beneath(pages, parent).map(({ id, title, slug, summary, path }) => ({
    title,
    slug,
    summary,
    path,
    pages: treeOf(pages, id),
  }))

/** Every page as the book is read: each, then those beneath it. */
const inReadingOrder = (pages: RevisionPage[], parent: string | null = null): RevisionPage[] =>
  beneath(pages, parent).flatMap((page) => [page, ...inReadingOrder(pages, page.id)])

async function listRevisions(req: PayloadRequest, book: string): Promise<Book['revisions']> {
  const { docs } = await req.payload.find({
    collection: 'book-revisions',
    where: { book: { equals: book } },
    sort: '-number',
    // Without its document, which is the whole book.
    select: { number: true, publishedAt: true, approvedBy: true, note: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs.map(({ number, publishedAt, approvedBy, note }) => ({
    number,
    publishedAt,
    approvedBy: approvedBy ?? '',
    note: note ?? '',
  }))
}

export async function buildBook(req: PayloadRequest): Promise<Book | null> {
  const { slug } = req.routeParams as { slug: string }
  const [book] = await loadBooks(req, (candidate) => candidate.slug === slug)
  if (!book) return null
  return {
    ...book.summary,
    draft: book.draft,
    pages: treeOf(book.pages),
    revisions: await listRevisions(req, book.id),
  }
}

const place = (page: RevisionPage | undefined): PagePlace | null =>
  page ? { title: page.title, path: page.path } : null

export async function buildPage(req: PayloadRequest): Promise<BookPage | null> {
  const asked = req.query?.path
  if (!hasText(asked)) throw new BadRead('Give a path')
  const path = asked.toLowerCase().replace(/\/$/, '')
  const books = await loadBooks(req, (book) => path.startsWith(`${book.path}/`))
  const book = books.find(({ pages }) => pages.some((page) => page.path === path))
  if (!book) return null

  const order = inReadingOrder(book.pages)
  const at = order.findIndex((page) => page.path === path)
  const page = order[at]
  const { title, slug, path: address, category, audience, revision, publishedAt } = book.summary
  return {
    title: page.title,
    slug: page.slug,
    summary: page.summary,
    path,
    book: { title, slug, path: address, category, audience },
    // A page's path begins with that of each page above it, and they come before it.
    ancestors: order.filter((above) => path.startsWith(`${above.path}/`)).map((it) => place(it)!),
    previous: place(order[at - 1]),
    next: place(order[at + 1]),
    body: await fillBody(req, page.body),
    revision,
    publishedAt,
    draft: book.draft,
  }
}
