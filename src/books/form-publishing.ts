import type { Call } from '@/components/admin/useEndpoint'
import type { BookRevision } from '@/payload-types'
import type { BookStatus } from './publishing'

/** What a book's form says about its publishing (payload decision 0008). */

/** "29 December 2026", in UTC, as a course's editions are dated. */
export const formDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

export function statusLine({ revision, publishedAt, changed }: BookStatus): string {
  if (revision === null || publishedAt === null) return 'Not published'
  const published = `Revision ${revision}, published ${formDate(publishedAt)}`
  return changed ? `${published}, with unpublished changes` : published
}

/** One revision in the form's list. */
export type RevisionRow = {
  id: string
  number: number
  date: string
  approvedBy: string | null
  note: string | null
}

type Stored = Pick<BookRevision, 'id' | 'number' | 'publishedAt' | 'approvedBy' | 'note'>

/** A book's status in words and its revisions, newest first, or why they were refused. */
export async function readPublishing(
  call: Call,
  book: string,
): Promise<{ line: string; revisions: RevisionRow[] } | { refused: string }> {
  const [status, list] = await Promise.all([
    call(`/library/books/${book}/status`, 'get'),
    // What a revision holds is left out: it is the whole book.
    call(
      `/book-revisions?where[book][equals]=${book}&sort=-number&depth=0&pagination=false&select[number]=true&select[publishedAt]=true&select[approvedBy]=true&select[note]=true`,
      'get',
    ),
  ])
  if (!status.ok) return { refused: status.messages[0] }
  if (!list.ok) return { refused: list.messages[0] }
  return {
    line: statusLine(status.body as BookStatus),
    revisions: (list.body.docs as Stored[]).map(
      ({ id, number, publishedAt, approvedBy, note }) => ({
        id,
        number,
        date: formDate(publishedAt),
        approvedBy: approvedBy ?? null,
        note: note ?? null,
      }),
    ),
  }
}
