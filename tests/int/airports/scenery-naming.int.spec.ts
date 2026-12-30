// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig, FormState } from 'payload'
import { Form, useAllFormFields, useField } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { SceneryNaming } from '@/components/admin/airports/SceneryNaming'
import { AdminShell } from '../courseware/modals'

/** A scenery row's part of the airport form: what choosing whom it names empties and shows. */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const config = {
  collections: [],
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

const NOTE = "This partner isn't published, so the library names nobody for this scenery."

/** What the CMS answers when asked to list the partner of an id. */
let partners: Record<string, () => Response>
let root: Root | null = null

beforeEach(() => {
  const listed = (status: string) => () => Response.json({ docs: [{ status }] })
  partners = {
    'draft-partner': listed('draft'),
    'live-partner': listed('published'),
    // To an account that reads published partners alone.
    'left-out-partner': () => Response.json({ docs: [] }),
    'unreadable-partner': () =>
      Response.json({ errors: [{ message: 'Not allowed.' }] }, { status: 403 }),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const id = /^\/api\/partners\?where\[id\]\[equals\]=([^&]+)/.exec(url)?.[1]
      return id ? partners[id]() : Response.json({})
    }),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

let values: Record<string, unknown> = {}
let choose: (by: string) => void

function Probe() {
  const [fields] = useAllFormFields()
  const { setValue } = useField<string>({ path: 'scenery.0.by' })
  React.useEffect(() => {
    values = Object.fromEntries(Object.entries(fields).map(([path, { value }]) => [path, value]))
    choose = setValue
  })
  return null
}

const field = (value: unknown) => ({ value, initialValue: value, valid: true })

async function show(row: { by: string; developer?: string; partner?: string }) {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const initialState: FormState = {
    'scenery.0.by': field(row.by),
    'scenery.0.developer': field(row.developer ?? null),
    'scenery.0.partner': field(row.partner ?? null),
    'scenery.1.developer': field('Another row'),
  }
  const naming = { path: 'scenery.0.naming' } as React.ComponentProps<typeof SceneryNaming>
  await act(async () =>
    root!.render(
      React.createElement(
        AppRouterContext,
        { value: router },
        React.createElement(
          AdminShell,
          { config },
          React.createElement(
            Form,
            { initialState },
            React.createElement(SceneryNaming, naming),
            React.createElement(Probe),
          ),
        ),
      ),
    ),
  )
  await settle()
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

async function change(by: string) {
  await act(async () => choose(by))
  await settle()
}

const names = () => [values['scenery.0.developer'], values['scenery.0.partner']]

describe('choosing whom a scenery row names', () => {
  it('leaves a row as it was opened', async () => {
    await show({ by: 'developer', developer: 'Example Dev' })
    expect(names()).toEqual(['Example Dev', null])
  })

  it('empties the field that hides, in that row alone', async () => {
    await show({ by: 'developer', developer: 'Example Dev' })
    await change('partner')
    expect(names()).toEqual([null, null])
    expect(values['scenery.1.developer']).toBe('Another row')
  })

  it('empties the partner when nobody is named', async () => {
    await show({ by: 'partner', partner: 'live-partner' })
    await change('none')
    expect(names()).toEqual([null, null])
  })
})

describe("the note about a scenery row's partner", () => {
  it.each([
    ['shows for one that is not published', 'draft-partner', true],
    ['does not show for a published one', 'live-partner', false],
    ['shows for one the account is not given', 'left-out-partner', true],
    ['does not show when the account may not read it', 'unreadable-partner', false],
  ])('%s', async (_name, partner, shown) => {
    await show({ by: 'partner', partner })
    expect(document.body.textContent?.includes(NOTE)).toBe(shown)
  })

  it('goes when the row no longer names a partner', async () => {
    await show({ by: 'partner', partner: 'draft-partner' })
    expect(document.body.textContent).toContain(NOTE)
    await change('none')
    expect(document.body.textContent).not.toContain(NOTE)
  })
})
