'use client'
import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Button,
  Drawer,
  toast,
  useAuth,
  useConfig,
  useDocumentEvents,
  useDocumentInfo,
  useDrawerSlug,
  useFormModified,
  useModal,
} from '@payloadcms/ui'
import type { UIFieldClientProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { BOOKS_EDITOR } from '@/books/access'
import { readPublishing, type RevisionRow } from '@/books/form-publishing'
import { mayActAs } from '@/cms-admin'
import type { User } from '@/payload-types'
import { LeaveGuard } from '../LeaveGuard'
import { useEndpoint } from '../useEndpoint'

/**
 * On a book's form: its status, "Publish" for whoever may, and its revisions. It asks the CMS
 * itself, each time the form opens, something is published, or Payload reports a save on the page
 * (the book's own, or a page's in a drawer).
 */
export const BookPublishing = (_props: UIFieldClientProps) => {
  const { id } = useDocumentInfo()
  const book = String(id)
  const { user } = useAuth<User>()
  const { mostRecentUpdate } = useDocumentEvents()

  const call = useEndpoint()
  const ask = useRef(call)
  useEffect(() => {
    ask.current = call
  })
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof readPublishing>> | null>(null)
  // Only the last read counts, whichever answers last.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const next = await readPublishing(ask.current, book)
    if (read === reads.current) setAnswer(next)
  }, [book])
  useEffect(() => {
    void load()
  }, [load, mostRecentUpdate])

  return (
    <section className="field-type book-publishing" aria-label="Publishing">
      <span className="book-publishing__label">Publishing</span>
      {answer && 'refused' in answer && <p role="alert">{answer.refused}</p>}
      {answer && 'line' in answer && (
        <p className="book-publishing__status" role="status">
          {answer.line}
        </p>
      )}
      {mayActAs(user, BOOKS_EDITOR) && <PublishButton book={book} onAnswered={load} />}
      {answer && 'revisions' in answer && <Revisions revisions={answer.revisions} />}
    </section>
  )
}

const NOTHING_TYPED = { approvedBy: '', note: '' }

/** "Publish", and the drawer it opens, where a refusal is shown. */
function PublishButton({ book, onAnswered }: { book: string; onAnswered: () => Promise<void> }) {
  const slug = useDrawerSlug('publish-book')
  const id = useId()
  const { openModal, closeModal } = useModal()
  const call = useEndpoint()
  const bookModified = useFormModified()
  // Held here, not in the drawer, so closing it by its cross or Escape loses nothing.
  const [typed, setTyped] = useState(NOTHING_TYPED)
  const [refused, setRefused] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const close = () => {
    closeModal(slug)
    setTyped(NOTHING_TYPED)
    setRefused([])
  }

  const publish = async () => {
    setBusy(true)
    const outcome = await call(`/library/books/${book}/publish`, 'post', typed)
    setBusy(false)
    // After a refusal too: someone else may have published or changed the book.
    void onAnswered()
    if (!outcome.ok) return setRefused(outcome.messages)
    close()
    toast.success(`Revision ${outcome.body.number} is published.`)
  }

  return (
    <>
      <LeaveGuard unsaved={Boolean(typed.approvedBy || typed.note)} />
      <Button size="small" margin={false} onClick={() => openModal(slug)}>
        Publish
      </Button>
      <Drawer slug={slug} title="Publish this book">
        <div className="book-publish">
          <p>The book and all its pages are published together, as they are saved now.</p>
          {bookModified && (
            <p>This form has changes you haven’t saved. Save them first to publish them too.</p>
          )}
          <div className="field-type">
            <label className="field-label" htmlFor={`${id}-approved-by`}>
              Approved by
            </label>
            <input
              id={`${id}-approved-by`}
              className="book-publish__input"
              maxLength={200}
              value={typed.approvedBy}
              onChange={(event) => setTyped({ ...typed, approvedBy: event.target.value })}
            />
          </div>
          <div className="field-type">
            <label className="field-label" htmlFor={`${id}-note`}>
              What changed
            </label>
            <textarea
              id={`${id}-note`}
              className="book-publish__input"
              rows={4}
              maxLength={500}
              value={typed.note}
              onChange={(event) => setTyped({ ...typed, note: event.target.value })}
            />
          </div>
          {refused.length > 0 && (
            <div className="book-publish__refused" role="alert">
              {refused.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}
          <div className="book-publish__actions">
            <Button buttonStyle="secondary" margin={false} disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button margin={false} disabled={busy} onClick={publish}>
              {busy ? 'Publishing…' : 'Publish'}
            </Button>
          </div>
        </div>
      </Drawer>
    </>
  )
}

/** Every revision, newest first; the number opens it. */
function Revisions({ revisions }: { revisions: RevisionRow[] }) {
  const {
    config: { routes },
  } = useConfig()
  return (
    <>
      <span className="book-publishing__label">Revisions</span>
      {revisions.length === 0 ? (
        <p className="book-publishing__none">No revisions yet.</p>
      ) : (
        <div className="table book-publishing__revisions">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Date</th>
                <th>Approved by</th>
                <th>What changed</th>
              </tr>
            </thead>
            <tbody>
              {revisions.map(({ id, number, date, approvedBy, note }) => (
                <tr key={id}>
                  <td>
                    <Link
                      href={formatAdminURL({
                        adminRoute: routes.admin,
                        path: `/collections/book-revisions/${id}`,
                      })}
                    >
                      {number}
                    </Link>
                  </td>
                  <td>{date}</td>
                  <td>{approvedBy ?? '—'}</td>
                  <td className="book-publishing__note">{note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
