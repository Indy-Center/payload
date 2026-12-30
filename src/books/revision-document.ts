import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import type { PayloadRequest } from 'payload'
import { idOf } from '@/courseware/ids'
import type { Book, BookPage } from '@/payload-types'

/**
 * A book as a revision keeps it, in `book-revisions`' `document` (payload decision 0008). The
 * book's audience, editors and Withdrawn aren't in it: they act as soon as they are saved.
 */
export type RevisionDocument = {
  title: string
  slug: string
  category: Book['category']
  /** The book's address. */
  path: string
  /** '' when unset, as a page's is. */
  summary: string
  /** Every page at every depth, by order then title: the order of those with the same parent. */
  pages: RevisionPage[]
}

export type RevisionPage = {
  id: string
  title: string
  slug: string
  summary: string
  path: string
  /** The id of the page it sits under; null at the top level. */
  parent: string | null
  order: number
  /** As stored: an upload or a linked page is its id, and may have been deleted since. */
  body: SerializedEditorState | null
}

/**
 * The document a publication would write now, or null when there is no such book. Read under
 * Payload, whose own reads may add to a body, so that a body is kept as it is stored.
 */
export async function buildRevisionDocument(
  req: PayloadRequest,
  bookId: string,
): Promise<RevisionDocument | null> {
  const { db } = req.payload
  const book = await db.findOne<Book>({
    collection: 'books',
    where: { id: { equals: bookId } },
    req,
  })
  if (!book) return null
  const { docs: pages } = await db.find<BookPage>({
    collection: 'book-pages',
    where: { book: { equals: bookId } },
    // The id last, so that two pages alike in both don't change places between two reads.
    sort: ['order', 'title', 'id'],
    limit: 0,
    pagination: false,
    req,
  })
  return {
    title: book.title,
    slug: book.slug!,
    category: book.category,
    path: book.path,
    summary: book.summary ?? '',
    pages: pages.map((page) => ({
      id: page.id,
      title: page.title,
      slug: page.slug!,
      summary: page.summary ?? '',
      path: page.path!,
      parent: idOf(page.parent),
      order: page.order,
      body: (page.body ?? null) as SerializedEditorState | null,
    })),
  }
}
