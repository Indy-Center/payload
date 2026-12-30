'use client'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Button, useConfig, useDocumentInfo } from '@payloadcms/ui'
import type { UIFieldClientProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { listPages } from '@/airports/page-list'
import { useAddDrawer } from '../courses/useAddDrawer'
import { useEndpoint } from '../useEndpoint'

/**
 * On an airport's form: its pages in order, each with its status and a link to its form, and "Add
 * page", a new page of this airport in a drawer. It asks the CMS itself, so adding a page reloads
 * the list and leaves what is unsaved on the airport's form alone.
 */
export const AirportPageList = (_props: UIFieldClientProps) => {
  const { id } = useDocumentInfo()
  const airport = String(id)
  const {
    config: { routes },
  } = useConfig()

  const call = useEndpoint()
  const ask = useRef(call)
  useEffect(() => {
    ask.current = call
  })
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof listPages>> | null>(null)
  // Only the last read counts, whichever answers last.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const next = await listPages(ask.current, airport)
    if (read === reads.current) setAnswer(next)
  }, [airport])
  useEffect(() => {
    void load()
  }, [load])

  const initialData = useMemo(() => ({ airport }), [airport])
  const { openDrawer, drawers } = useAddDrawer({
    collectionSlug: 'airport-pages',
    initialData,
    onSaved: () => void load(),
  })

  return (
    <section className="field-type airport-page-list" aria-label="Pages">
      <span className="airport-page-list__label">Pages</span>
      {answer && 'refused' in answer && <p role="alert">{answer.refused}</p>}
      {answer && 'pages' in answer && answer.pages.length === 0 && (
        <p className="airport-page-list__none">No pages yet.</p>
      )}
      {answer && 'pages' in answer && answer.pages.length > 0 && (
        <ul className="airport-page-list__pages">
          {answer.pages.map((page) => (
            <li key={page.id}>
              <Link
                href={formatAdminURL({
                  adminRoute: routes.admin,
                  path: `/collections/airport-pages/${page.id}`,
                })}
              >
                {page.title}
              </Link>{' '}
              <span className="airport-page-list__status">{page.status}</span>
            </li>
          ))}
        </ul>
      )}
      <Button buttonStyle="secondary" size="small" margin={false} onClick={openDrawer}>
        Add page
      </Button>
      {drawers}
    </section>
  )
}
