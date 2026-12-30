// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig, ServerFunctionClient } from 'payload'
import { DocumentInfoProvider, useDocumentDrawerContext } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { BookPageTree } from '@/components/admin/books/BookPageTree'
import { AdminShell, withChildren } from '../courseware/modals'

/** The tree of a book's pages on its form, in the browser: its links and "Add page". */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const DocumentInfo = withChildren(DocumentInfoProvider)

const config = {
  collections: [{ slug: 'books', admin: {}, fields: [] }],
  globals: [],
  serverURL: '',
  routes: { admin: '/admin', api: '/api' },
  admin: { routes: {}, autoLogin: false, user: 'users' },
} as unknown as ClientConfig

const nowhere = () => {}
const router = {
  back: nowhere,
  forward: nowhere,
  refresh: nowhere,
  push: nowhere,
  replace: nowhere,
  prefetch: nowhere,
  bfcacheId: 'test',
} as AppRouterInstance

type Row = { id: string; title: string; parent: string | null }

/** What the CMS holds. */
let pages: Row[]
let refuse = false
let root: Root | null = null

/** Stands in for Payload's form of a new page: its Save creates one. */
function StandInForm() {
  const { onSave } = useDocumentDrawerContext()
  const create = () => {
    pages.push({ id: 'new-page', title: 'Just added', parent: null })
    onSave?.({ doc: { id: 'new-page' }, operation: 'create' } as unknown as Parameters<
      NonNullable<typeof onSave>
    >[0])
  }
  return React.createElement('button', { type: 'button', onClick: create }, 'Save the form')
}

const serverFunction = vi.fn(
  async ({ name }: { name: string; args: { docID?: string; initialData?: unknown } }) =>
    name === 'render-document' ? { Document: React.createElement(StandInForm) } : {},
)

beforeEach(() => {
  pages = []
  refuse = false
  serverFunction.mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!String(url).startsWith('/api/book-pages?')) return Response.json({})
      if (refuse) return Response.json({ errors: [{ message: 'Not allowed.' }] }, { status: 403 })
      return Response.json({ docs: pages })
    }),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

async function show() {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const props = { path: 'pages' } as React.ComponentProps<typeof BookPageTree>
  const form = { id: 'book-1', collectionSlug: 'books' } as React.ComponentProps<
    typeof DocumentInfo
  >
  await act(async () =>
    root!.render(
      React.createElement(
        AppRouterContext,
        { value: router },
        React.createElement(
          AdminShell,
          { config, serverFunction: serverFunction as unknown as ServerFunctionClient },
          React.createElement(DocumentInfo, form, React.createElement(BookPageTree, props)),
        ),
      ),
    ),
  )
  await settle()
}

async function press(name: string) {
  const found = [...document.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  )
  if (!found) throw new Error(`No button "${name}"`)
  await act(async () => found.click())
  await settle()
}

/** Each link in the tree: how many lists it is in, its words and where it goes. */
const links = () =>
  [...document.querySelectorAll('.book-page-tree li > a')].map((link) => {
    let depth = 0
    for (let at = link.closest('ul'); at; at = at.parentElement!.closest('ul')) depth++
    return [depth, link.textContent, link.getAttribute('href')]
  })

describe("the tree of pages on a book's form", () => {
  it('links to each page, those beneath another in a list of their own', async () => {
    pages = [
      { id: 'page-1', title: 'Example page', parent: null },
      { id: 'page-2', title: 'Beneath it', parent: 'page-1' },
    ]
    await show()
    expect(links()).toEqual([
      [1, 'Example page', '/admin/collections/book-pages/page-1'],
      [2, 'Beneath it', '/admin/collections/book-pages/page-2'],
    ])
  })

  it('says when there are none', async () => {
    await show()
    expect(document.body.textContent).toContain('No pages yet.')
  })

  it('says why it could not be read, not that there are none', async () => {
    refuse = true
    await show()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Not allowed.')
    expect(document.body.textContent).not.toContain('No pages yet.')
  })

  it('adds a page with the book set, and shows it once saved', async () => {
    await show()
    await press('Add page')
    const [opened] = serverFunction.mock.calls
      .map(([call]) => call)
      .filter(({ name }) => name === 'render-document')
    expect(opened.args.docID).toBeUndefined()
    expect(opened.args.initialData).toEqual({ book: 'book-1' })

    await press('Save the form')
    expect(links().map(([, title]) => title)).toEqual(['Just added'])
  })
})
