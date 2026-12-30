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
import { AirportPageList } from '@/components/admin/airports/AirportPageList'
import { AdminShell, withChildren } from '../courseware/modals'

/** The list of an airport's pages on its form, in the browser: its rows and "Add page". */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const DocumentInfo = withChildren(DocumentInfoProvider)

const config = {
  collections: [{ slug: 'airports', admin: {}, fields: [] }],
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

type Row = { id: string; title: string; _status: 'draft' | 'published' }

/** What the CMS holds: each page's newest version. None of them has been published. */
let pages: Row[]
let refuse = false
let root: Root | null = null

/** Stands in for Payload's form of a new page: its Save creates one. */
function StandInForm() {
  const { onSave } = useDocumentDrawerContext()
  const create = () => {
    pages.push({ id: 'new-page', title: 'Just added', _status: 'draft' })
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
      if (!String(url).startsWith('/api/airport-pages?')) return Response.json({})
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
  const props = { path: 'pages' } as React.ComponentProps<typeof AirportPageList>
  const form = { id: 'airport-1', collectionSlug: 'airports' } as React.ComponentProps<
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
          React.createElement(DocumentInfo, form, React.createElement(AirportPageList, props)),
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

const rows = () =>
  [...document.querySelectorAll('.airport-page-list li')].map((row) => [
    row.querySelector('a')?.textContent,
    row.querySelector('a')?.getAttribute('href'),
    row.querySelector('span')?.textContent,
  ])

describe("the list of pages on an airport's form", () => {
  it('links to each page and says its status', async () => {
    pages = [{ id: 'page-1', title: 'Example page', _status: 'published' }]
    await show()
    expect(rows()).toEqual([
      ['Example page', '/admin/collections/airport-pages/page-1', 'Published'],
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

  it('adds a page with the airport set, and lists it once saved', async () => {
    await show()
    await press('Add page')
    const [opened] = serverFunction.mock.calls
      .map(([call]) => call)
      .filter(({ name }) => name === 'render-document')
    expect(opened.args.docID).toBeUndefined()
    expect(opened.args.initialData).toEqual({ airport: 'airport-1' })

    await press('Save the form')
    expect(rows().map(([title]) => title)).toEqual(['Just added'])
  })
})
