'use client'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Button, useConfig, useDocumentInfo } from '@payloadcms/ui'
import type { UIFieldClientProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { readPageTree, type TreePage } from '@/books/page-tree'
import { useAddDrawer } from '../courses/useAddDrawer'
import { useEndpoint } from '../useEndpoint'

/** Pages as a list, each with a link to its form and the list of those beneath it. */
function Pages({ pages, hrefFor }: { pages: TreePage[]; hrefFor: (id: string) => string }) {
  return (
    <ul className="book-page-tree__pages">
      {pages.map(({ id, title, beneath }) => (
        <li key={id}>
          <Link href={hrefFor(id)}>{title}</Link>
          {beneath.length > 0 && <Pages pages={beneath} hrefFor={hrefFor} />}
        </li>
      ))}
    </ul>
  )
}

/**
 * On a book's form: its pages as a tree, each a link to its form, and "Add page", a new page of
 * this book in a drawer. It asks the CMS itself, so adding a page reloads the tree and leaves what
 * is unsaved on the book's form alone.
 */
export const BookPageTree = (_props: UIFieldClientProps) => {
  const { id } = useDocumentInfo()
  const book = String(id)
  const {
    config: { routes },
  } = useConfig()

  const call = useEndpoint()
  const ask = useRef(call)
  useEffect(() => {
    ask.current = call
  })
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof readPageTree>> | null>(null)
  // Only the last read counts, whichever answers last.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const next = await readPageTree(ask.current, book)
    if (read === reads.current) setAnswer(next)
  }, [book])
  useEffect(() => {
    void load()
  }, [load])

  const initialData = useMemo(() => ({ book }), [book])
  const { openDrawer, drawers } = useAddDrawer({
    collectionSlug: 'book-pages',
    initialData,
    onSaved: () => void load(),
  })

  return (
    <section className="field-type book-page-tree" aria-label="Pages">
      <span className="book-page-tree__label">Pages</span>
      {answer && 'refused' in answer && <p role="alert">{answer.refused}</p>}
      {answer && 'pages' in answer && answer.pages.length === 0 && (
        <p className="book-page-tree__none">No pages yet.</p>
      )}
      {answer && 'pages' in answer && answer.pages.length > 0 && (
        <Pages
          pages={answer.pages}
          hrefFor={(page) =>
            formatAdminURL({ adminRoute: routes.admin, path: `/collections/book-pages/${page}` })
          }
        />
      )}
      <Button buttonStyle="secondary" size="small" margin={false} onClick={openDrawer}>
        Add page
      </Button>
      {drawers}
    </section>
  )
}
