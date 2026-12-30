import { sql } from '@payloadcms/db-postgres'
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionBeforeValidateHook,
  type FieldHook,
  type PayloadRequest,
  type RelationshipFieldSingleValidation,
} from 'payload'
import { relationship } from 'payload/shared'
import { idOf } from '@/courseware/ids'
import type { Book, BookPage } from '@/payload-types'
import { databaseOf } from '@/stale-save'

/**
 * How a book's pages nest and what their paths are (payload decision 0008). Everything is read past
 * access: a rule holds whoever saves.
 */

const STAYS = 'A page stays in its book. Make a new page in the other book.'
const SAME_BOOK = "A page's parent is in the same book."
const UNDER_ITSELF = "A page can't sit under itself."

const storedPage = (req: PayloadRequest, id: string) =>
  req.payload.findByID({
    collection: 'book-pages',
    id,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req,
  })

/** A page and those above it, up to the top level, as stored; none when the book lacks the page. */
async function withThoseAbove(req: PayloadRequest, book: string, page: string | null) {
  if (!page) return []
  const { docs } = await req.payload.find({
    collection: 'book-pages',
    where: { book: { equals: book } },
    select: { slug: true, parent: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const pages = new Map(docs.map((doc) => [doc.id, doc]))
  const found = []
  for (let next = pages.get(page); next; next = pages.get(idOf(next.parent) ?? '')) found.push(next)
  return found
}

/** The stored book is looked up, because the check a form makes doesn't reliably have it. */
export const pageBook: RelationshipFieldSingleValidation = async (value, options) => {
  const valid = await relationship(value, options)
  if (valid !== true || options.operation !== 'update' || !options.id) return valid
  const stored = await storedPage(options.req, String(options.id))
  return stored && idOf(stored.book) !== idOf(value as BookPage['book']) ? STAYS : true
}

export const pageParent: RelationshipFieldSingleValidation = async (value, options) => {
  // Without the picker's filter, whose refusal doesn't say what is wrong.
  const valid = await relationship(value, { ...options, filterOptions: undefined })
  const parent = idOf(value as BookPage['parent'])
  const book = idOf((options.data as Partial<BookPage>).book)
  // Without a book, the book is refused.
  if (valid !== true || !parent || !book) return valid
  const above = await withThoseAbove(options.req, book, parent)
  if (above.length === 0) return SAME_BOOK
  return above.some(({ id }) => id === options.id) ? UNDER_ITSELF : true
}

/** Whatever was sent, the path is the book's address and the slugs down to the page's own. */
export const setPath: FieldHook<BookPage> = async ({ data, req }) => {
  const id = idOf(data?.book)
  const book =
    id &&
    (await req.payload.findByID({
      collection: 'books',
      id,
      depth: 0,
      select: { path: true },
      disableErrors: true,
      overrideAccess: true,
      req,
    }))
  // Without a book or a slug the save is refused.
  if (!book || !data?.slug) return null
  const above = await withThoseAbove(req, id, idOf(data.parent))
  return [book.path, ...above.map(({ slug }) => slug).reverse(), data.slug].join('/')
}

/**
 * Makes the changes to a book's pages, and its publications, wait for each other, until the
 * request's transaction ends. Two at once could otherwise put two pages under each other, miss each
 * other's paths, or publish half of a change.
 */
export async function lockBook(req: PayloadRequest, book: string | null) {
  if (!book) return
  const { db, table } = await databaseOf(req, 'books')
  await db.execute(
    sql`SELECT 1 FROM ${sql.identifier(table)} WHERE "id"::text = ${book} FOR UPDATE`,
  )
}

export const pageSavesWait: CollectionBeforeValidateHook<BookPage> = async ({
  data,
  originalDoc,
  req,
}) => {
  await lockBook(req, idOf(originalDoc?.book ?? data?.book))
  return data
}

/**
 * Writes the path of every page of the book that has another than its own, in the request's
 * transaction and under Payload: no hook runs for them, and `updatedAt` stays, so an open form can
 * still be saved.
 */
async function rewritePaths(req: PayloadRequest, book: string) {
  const { db, table } = await databaseOf(req, 'book-pages')
  const { table: books } = await databaseOf(req, 'books')
  const pages = sql.identifier(table)
  const write = (path: ReturnType<typeof sql>) => sql`
    WITH RECURSIVE "tree" AS (
      SELECT "page"."id", "book"."path" || '/' || "page"."slug" AS "path"
      FROM ${pages} "page" JOIN ${sql.identifier(books)} "book" ON "book"."id" = "page"."book_id"
      WHERE "book"."id" = ${book} AND "page"."parent_id" IS NULL
      UNION ALL
      SELECT "page"."id", "tree"."path" || '/' || "page"."slug"
      FROM ${pages} "page" JOIN "tree" ON "page"."parent_id" = "tree"."id"
    )
    UPDATE ${pages} "page" SET "path" = ${path} FROM "tree"
    WHERE "page"."id" = "tree"."id" AND "page"."path" IS DISTINCT FROM "tree"."path"`
  // Emptied first: a page may take the path another is about to leave, and paths are unique.
  await db.execute(write(sql`NULL`))
  await db.execute(write(sql`"tree"."path"`))
}

/** After a page is saved: those beneath it follow its slug and its parent. */
export const pagesFollowPage: CollectionAfterChangeHook<BookPage> = async ({ data, doc, req }) => {
  // From `data`, because `doc` holds only the fields the save asked for.
  const book = idOf(data.book)
  if (book) await rewritePaths(req, book)
  return doc
}

/** After a book is saved: its pages follow its address. */
export const pagesFollowBook: CollectionAfterChangeHook<Book> = async ({ doc, operation, req }) => {
  if (operation === 'update') await rewritePaths(req, doc.id)
  return doc
}

const countPages = async (req: PayloadRequest, field: 'book' | 'parent', id: string | number) =>
  (
    await req.payload.count({
      collection: 'book-pages',
      where: { [field]: { equals: id } },
      overrideAccess: true,
      req,
    })
  ).totalDocs

const refuse = (message: string) => new APIError(message, 400, null, true)

/** Refuses to delete a page that has pages directly beneath it. */
export const refuseDeleteWithPagesBeneath: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const page = await storedPage(req, String(id))
  if (!page) return
  await lockBook(req, idOf(page.book))
  const beneath = await countPages(req, 'parent', id)
  if (beneath > 0)
    throw refuse(`${page.title} has ${beneath} pages beneath it. Delete or move them first.`)
}

/** Refuses to delete a book that has pages, at any depth. */
export const refuseDeleteWithPages: CollectionBeforeDeleteHook = async ({ id, req }) => {
  await lockBook(req, String(id))
  const pages = await countPages(req, 'book', id)
  if (pages === 0) return
  const { title } = await req.payload.findByID({
    collection: 'books',
    id: String(id),
    depth: 0,
    overrideAccess: true,
    req,
  })
  throw refuse(`${title} has ${pages} pages. Delete them first.`)
}
