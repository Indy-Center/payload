import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'

/**
 * What the CMS serves to the library for its books: the contract (payload decision 0008).
 *
 * Each read is a GET that takes the library's server credential, `LIBRARY_API_TOKEN`, as a bearer
 * token; anyone else, the other apps included, gets 401. No answer may be stored
 * (`Cache-Control: private, no-store`).
 *
 * - `GET /api/library/books` is `LibraryBooks`: every served book, which is one that has been
 *   published and isn't withdrawn. `?category=` and `?audience=` each narrow it to one value; one
 *   there isn't is a 400.
 * - `GET /api/library/books/:slug` is `Book`, or a 404.
 * - `GET /api/library/pages?path=<path>` is `BookPage`: the page of a served book at that path, in
 *   any case and with or without a `/` at its end, or a 404. Without a path it is a 400.
 *
 * Each gives a book as its newest revision has it, never as it has been edited since. With
 * `?preview=true` the book and page reads give the working copy instead, by the slug and paths it
 * has now, and a book never published is served too; a withdrawn one still isn't.
 *
 * **The CMS holds nothing back by audience.** It serves `audience` on every book and page, and the
 * library decides who sees a `staff` book. **The library must not send a preview to someone who may
 * not see one**: the CMS serves it to the token without asking who it is for.
 */

export type LibraryBooks = {
  /** By category (policies, then handbooks, staff handbooks and guides), then title. */
  books: BookSummary[]
}

export type BookSummary = {
  title: string
  slug: string
  /** The book's address, such as `/docs/atc-handbook`. */
  path: string
  category: 'policy' | 'handbook' | 'staff-handbook' | 'guide'
  /** As saved on the book now, not as it was at publication. */
  audience: 'everyone' | 'staff'
  /** Empty when unset. */
  summary: string
  /** The newest revision; null only in a preview of a book never published. */
  revision: number | null
  publishedAt: string | null
  /** Empty when unset. */
  approvedBy: string
}

export type Book = BookSummary & {
  /** True when this is the working copy and it differs from the newest revision. */
  draft: boolean
  /** The top-level pages, each with those beneath it, by `order` then title at every level. */
  pages: BookPageNode[]
  /** Every revision, newest first. */
  revisions: { number: number; publishedAt: string; approvedBy: string; note: string }[]
}

export type BookPageNode = {
  title: string
  slug: string
  summary: string
  path: string
  pages: BookPageNode[]
}

export type BookPage = {
  title: string
  slug: string
  summary: string
  path: string
  book: {
    title: string
    slug: string
    path: string
    category: BookSummary['category']
    audience: BookSummary['audience']
  }
  /** The pages above it, from the top level down; empty for a top-level page. */
  ancestors: PagePlace[]
  /** The pages before and after it reading the book in order, depth first; null at either end. */
  previous: PagePlace | null
  next: PagePlace | null
  /**
   * Lexical's JSON, drawn by `@indy-center/svelte`'s `RichText`; null when empty. Its uploads and
   * links are filled in as those of a `PilotPage` are (`src/pilots/document.ts`), in a preview too.
   */
  body: SerializedEditorState | null
  /** The book's, as `draft` is: a book is published as a whole. */
  revision: number | null
  publishedAt: string | null
  /** True when this is the working copy of a book that differs from its newest revision. */
  draft: boolean
}

export type PagePlace = { title: string; path: string }
