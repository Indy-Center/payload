import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import type { Book } from '@/payload-types'
import { databaseOf } from '@/stale-save'
import type { RevisionDocument } from './revision-document'

/**
 * What readers have of every book (payload decision 0008): the newest revision of each that isn't
 * withdrawn. Read under Payload, because a revision's document is a whole book, and these take only
 * a few values out of each.
 */

/** A served book as its newest revision has it, but for the audience, which is the book's now. */
export type NewestRevision = Omit<RevisionDocument, 'pages'> & {
  /** The revision's id, and the book's. */
  id: string
  book: string
  number: number
  publishedAt: string
  approvedBy: string
  audience: Book['audience']
}

type Rows<T> = { rows: T[] }

/** The newest revision of each served book as `revision`, with its `book`, to select from. */
async function served(req: PayloadRequest) {
  const { db, table } = await databaseOf(req, 'book-revisions')
  const { table: bookTable } = await databaseOf(req, 'books')
  const revisions = sql.identifier(table)
  const from = sql`
    (SELECT DISTINCT ON ("book_id") "id" FROM ${revisions} ORDER BY "book_id", "number" DESC) "newest"
    JOIN ${revisions} "revision" ON "revision"."id" = "newest"."id"
    JOIN ${sql.identifier(bookTable)} "book"
      ON "book"."id" = "revision"."book_id" AND "book"."withdrawn" IS NOT TRUE`
  return { db, from }
}

/** Every served book, the one published last first. */
export async function newestRevisions(req: PayloadRequest): Promise<NewestRevision[]> {
  const { db, from } = await served(req)
  const { rows } = (await db.execute(sql`
    SELECT "revision"."id", "book"."id" AS "book", "revision"."number",
      "revision"."published_at" AS "publishedAt", "revision"."approved_by" AS "approvedBy",
      "book"."audience",
      "revision"."document"->>'title' AS "title", "revision"."document"->>'slug' AS "slug",
      "revision"."document"->>'category' AS "category", "revision"."document"->>'path' AS "path",
      "revision"."document"->>'summary' AS "summary"
    FROM ${from}
    ORDER BY "revision"."published_at" DESC, "revision"."id"`)) as unknown as Rows<NewestRevision>
  return rows.map((row) => ({
    ...row,
    // As the driver gives them: a numeric as a string, and a date in Postgres's own form.
    number: Number(row.number),
    publishedAt: new Date(row.publishedAt).toISOString(),
    approvedBy: row.approvedBy ?? '',
  }))
}

/** Of these pages of books, by id, those readers have, with the path and title they have there. */
export async function publishedBookPages(
  req: PayloadRequest,
  ids: string[],
): Promise<Map<string, { path: string; title: string }>> {
  const { db, from } = await served(req)
  const wanted = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )
  const { rows } = (await db.execute(sql`
    SELECT "page"->>'id' AS "id", "page"->>'path' AS "path", "page"->>'title' AS "title"
    FROM ${from}
    CROSS JOIN LATERAL jsonb_array_elements("revision"."document"->'pages') "page"
    WHERE "page"->>'id' IN (${wanted})`)) as unknown as Rows<{
    id: string
    path: string
    title: string
  }>
  return new Map(rows.map(({ id, path, title }) => [id, { path, title }]))
}
