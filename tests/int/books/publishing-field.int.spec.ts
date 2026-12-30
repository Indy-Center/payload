// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig } from 'payload'
import { DocumentInfoProvider, useDocumentEvents } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { BookPublishing } from '@/components/admin/books/BookPublishing'
import { AdminShell, withChildren } from '../courseware/modals'

/** A book's status, Publish drawer and revisions on its form, in the browser. */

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

type Row = {
  id: string
  number: number
  publishedAt: string
  approvedBy: string | null
  note: string | null
}

const DATE = '2026-12-29T12:00:00.000Z'

/** What the CMS holds, newest revision first. */
let revisions: Row[]
let changed: boolean
/** The message the CMS refuses a publication with, if it does. */
let refusal: string | null
let sent: unknown[]
let roles: string[]
let root: Root | null = null

beforeEach(() => {
  revisions = []
  changed = true
  refusal = null
  sent = []
  roles = ['books:editor']
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string, init?: RequestInit) => {
      const url = String(address)
      // The admin asks who is signed in as it opens.
      if (url.startsWith('/api/users/me')) return Response.json({ user: { id: 'someone', roles } })
      if (url === '/api/library/books/book-1/status')
        return Response.json({
          revision: revisions[0]?.number ?? null,
          publishedAt: revisions[0]?.publishedAt ?? null,
          changed,
        })
      if (url.startsWith('/api/book-revisions?')) return Response.json({ docs: revisions })
      if (url === '/api/library/books/book-1/publish' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        sent.push(body)
        if (refusal) return Response.json({ errors: [{ message: refusal }] }, { status: 400 })
        const number = revisions.length + 1
        revisions = [{ id: `revision-${number}`, number, publishedAt: DATE, ...body }, ...revisions]
        changed = false
        return Response.json({ number })
      }
      return Response.json({})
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

/** Stands in for a page saved in a drawer over the form, which Payload reports. */
function SavePageInDrawer() {
  const { reportUpdate } = useDocumentEvents()
  const save = () => {
    changed = true
    reportUpdate({ id: 'page-1', entitySlug: 'book-pages', operation: 'update' } as Parameters<
      typeof reportUpdate
    >[0])
  }
  return React.createElement('button', { type: 'button', onClick: save }, 'Save a page')
}

async function show() {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const props = { path: 'publishing' } as React.ComponentProps<typeof BookPublishing>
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
          { config },
          React.createElement(
            DocumentInfo,
            form,
            React.createElement(BookPublishing, props),
            React.createElement(SavePageInDrawer),
          ),
        ),
      ),
    ),
  )
  await settle()
}

const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((each) => each.textContent?.trim() === name)

async function press(name: string, within?: ParentNode) {
  const found = button(name, within)
  if (!found) throw new Error(`No button "${name}"`)
  await act(async () => found.click())
  await settle()
}

const drawer = () => document.querySelector('.book-publish')
const line = () => document.querySelector('.book-publishing__status')?.textContent
const alert = () => drawer()?.querySelector('[role="alert"]')?.textContent

const box = (label: string) => {
  const found = [...drawer()!.querySelectorAll('label')].find((each) => each.textContent === label)
  return document.getElementById(found!.htmlFor) as HTMLInputElement | HTMLTextAreaElement
}

async function type(label: string, words: string) {
  const input = box(label)
  const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!
  await act(async () => {
    set!.call(input, words)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** The rows of the revisions list, cell by cell. */
const rows = () =>
  [...document.querySelectorAll('.book-publishing tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent),
  )

describe("publishing on a book's form", () => {
  it('shows the status, and each revision with a link to it', async () => {
    revisions = [
      { id: 'revision-2', number: 2, publishedAt: DATE, approvedBy: null, note: null },
      { id: 'revision-1', number: 1, publishedAt: DATE, approvedBy: 'Someone', note: 'The first.' },
    ]
    await show()
    expect(line()).toBe('Revision 2, published 29 December 2026, with unpublished changes')
    expect(rows()).toEqual([
      ['2', '29 December 2026', '—', '—'],
      ['1', '29 December 2026', 'Someone', 'The first.'],
    ])
    expect(
      [...document.querySelectorAll('.book-publishing tbody a')].map((a) => a.getAttribute('href')),
    ).toEqual([
      '/admin/collections/book-revisions/revision-2',
      '/admin/collections/book-revisions/revision-1',
    ])
  })

  it('publishes from the drawer, then closes it and shows the new revision', async () => {
    await show()
    expect(line()).toBe('Not published')
    expect(document.body.textContent).toContain('No revisions yet.')

    await press('Publish')
    await type('Approved by', 'A made-up director')
    await type('What changed', 'Everything.')
    await press('Publish', drawer()!)

    expect(sent).toEqual([{ approvedBy: 'A made-up director', note: 'Everything.' }])
    expect(drawer()).toBeNull()
    expect(line()).toBe('Revision 1, published 29 December 2026')
    expect(rows()).toEqual([['1', '29 December 2026', 'A made-up director', 'Everything.']])

    // The next publication starts empty.
    await press('Publish')
    expect([box('Approved by').value, box('What changed').value]).toEqual(['', ''])
  })

  it('shows a refusal in the drawer, which stays open with what was typed', async () => {
    refusal = 'Say who approved this policy.'
    await show()
    await press('Publish')
    await type('What changed', 'Everything.')
    await press('Publish', drawer()!)

    expect(alert()).toBe('Say who approved this policy.')
    expect(box('What changed').value).toBe('Everything.')
    // Typing the answer leaves the message where it is.
    await type('Approved by', 'A made-up director')
    expect(alert()).toBe('Say who approved this policy.')

    refusal = null
    await press('Publish', drawer()!)
    expect(drawer()).toBeNull()
    expect(line()).toBe('Revision 1, published 29 December 2026')
  })

  it('drops what was typed, and the refusal, on Cancel', async () => {
    refusal = 'Add a page before publishing.'
    await show()
    await press('Publish')
    await type('What changed', 'Everything.')
    await press('Publish', drawer()!)
    await press('Cancel', drawer()!)
    expect(drawer()).toBeNull()

    await press('Publish')
    expect(alert()).toBeUndefined()
    expect(box('What changed').value).toBe('')
  })

  it('takes no more than the CMS does', async () => {
    await show()
    await press('Publish')
    expect([box('Approved by').maxLength, box('What changed').maxLength]).toEqual([200, 500])
  })

  it("has no button for the book's named editor", async () => {
    revisions = [{ id: 'revision-1', number: 1, publishedAt: DATE, approvedBy: null, note: null }]
    changed = false
    roles = []
    await show()
    expect(line()).toBe('Revision 1, published 29 December 2026')
    expect(rows()).toHaveLength(1)
    expect(button('Publish')).toBeUndefined()
  })

  it('has one for the CMS admin', async () => {
    roles = ['cms:admin']
    await show()
    expect(button('Publish')).toBeDefined()
  })

  it('follows a page saved in a drawer over the form', async () => {
    revisions = [{ id: 'revision-1', number: 1, publishedAt: DATE, approvedBy: null, note: null }]
    changed = false
    await show()
    await press('Save a page')
    expect(line()).toBe('Revision 1, published 29 December 2026, with unpublished changes')
  })
})
