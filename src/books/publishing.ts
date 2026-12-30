import { isDeepStrictEqual } from 'node:util'
import {
  APIError,
  Forbidden,
  NotFound,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from 'payload'
import { hasText } from '@/has-text'
import type { BookRevision } from '@/payload-types'
import { isBooksEditor, mayReadBook } from './access'
import { lockBook } from './pages'
import { buildRevisionDocument } from './revision-document'

/**
 * Publishing a book as a whole (payload decision 0008): each publication keeps the book and its
 * pages as a numbered revision, and nothing changes one afterwards. Whether a book has changed is
 * told by comparing documents, because a page's path can change without its `updatedAt` moving.
 */

/** What `GET /api/library/books/:id/status` answers. */
export type BookStatus = {
  /** The newest revision's number, and when it was published; null for a book never published. */
  revision: number | null
  publishedAt: string | null
  /** Whether publishing now would differ from it, or, with none, whether the book has a page. */
  changed: boolean
}

const refuse = (message: string, status = 400) => new APIError(message, status, null, true)

async function newestRevision(req: PayloadRequest, book: string): Promise<BookRevision | null> {
  const { docs } = await req.payload.find({
    collection: 'book-revisions',
    where: { book: { equals: book } },
    sort: '-number',
    limit: 1,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return docs[0] ?? null
}

const typed = (value: unknown) => (hasText(value) ? value.trim() : null)

/**
 * Publishes a book as the signed-in person and gives the revision's number. It must run in a
 * transaction: the book is locked until that ends, so publications of one book, and saves of its
 * pages, wait for each other and no two are given one number.
 */
export async function publishBook(
  req: PayloadRequest,
  id: string,
  sent: { approvedBy?: unknown; note?: unknown },
): Promise<{ number: number }> {
  if (!isBooksEditor(req)) throw refuse('A books editor publishes a book.', 403)
  await lockBook(req, id)
  const book = await req.payload.findByID({
    collection: 'books',
    id,
    depth: 0,
    overrideAccess: true,
    req,
  })
  if (book.withdrawn) throw refuse('This book is withdrawn. Clear Withdrawn first.')
  const document = await buildRevisionDocument(req, id)
  if (!document) throw new NotFound(req.t)
  if (document.pages.length === 0) throw refuse('Add a page before publishing.')
  const approvedBy = typed(sent.approvedBy)
  if (book.category === 'policy' && !approvedBy) throw refuse('Say who approved this policy.')
  const newest = await newestRevision(req, id)
  if (newest && isDeepStrictEqual(newest.document, document))
    throw refuse(`Nothing has changed since revision ${newest.number}.`)

  const { number } = await req.payload.create({
    collection: 'book-revisions',
    data: {
      book: id,
      number: (newest?.number ?? 0) + 1,
      publishedAt: new Date().toISOString(),
      publishedBy: req.user!.id,
      approvedBy,
      note: typed(sent.note),
      document,
    },
    depth: 0,
    // Access lets nobody write a revision; this is the one place that does.
    overrideAccess: true,
    req,
  })
  return { number }
}

/** A book's status, for someone who may read the book. */
export async function bookStatus(req: PayloadRequest, id: string): Promise<BookStatus> {
  if (!(await mayReadBook(req, id))) throw new Forbidden(req.t)
  const document = await buildRevisionDocument(req, id)
  if (!document) throw new NotFound(req.t)
  const newest = await newestRevision(req, id)
  return {
    revision: newest?.number ?? null,
    publishedAt: newest?.publishedAt ?? null,
    changed: newest ? !isDeepStrictEqual(newest.document, document) : document.pages.length > 0,
  }
}

/** Refuses to delete a book that has a revision. */
export const refuseDeletePublished: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const book = String(id)
  // A publication under way is waited for.
  await lockBook(req, book)
  if (!(await newestRevision(req, book))) return
  const { title } = await req.payload.findByID({
    collection: 'books',
    id: book,
    depth: 0,
    overrideAccess: true,
    req,
  })
  throw refuse(`${title} has been published. Withdraw it instead.`)
}
