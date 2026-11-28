// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig, FormState } from 'payload'
import { Form, useForm } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { OutlineResourcePicker } from '@/components/admin/OutlineResourcePicker'
import { AdminShell, withChildren } from './modals'

/** An outline item's resource picker (decision 0078), in a form of Payload's own. */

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

// A third-level item, as the picker is the same one at every level.
const PATH = 'lessonOutline.0.items.0.items.0.resources'
const DESCRIPTION = "From this lesson plan's resources. 🔒 is teacher-only."

type Row = { id: string; title?: string; teacherOnly?: boolean }
const ROWS: Row[] = [
  { id: 'r1', title: 'Chart' },
  { id: 'r2', title: 'Answers', teacherOnly: true },
  { id: 'r3', title: 'Video' },
]

const state = (value: unknown) => ({ value, initialValue: value, valid: true })
/** A form holding these resource rows, and this item's picks. */
function formState(rows: Row[], picks: string[] | null): FormState {
  return {
    resources: { ...state(rows.length), rows: rows.map(({ id }) => ({ id })) },
    ...Object.fromEntries(
      rows.flatMap(({ id, title, teacherOnly }, index) => [
        [`resources.${index}.id`, state(id)],
        [`resources.${index}.title`, state(title)],
        [`resources.${index}.teacherOnly`, state(teacherOnly ?? false)],
      ]),
    ),
    [PATH]: state(picks),
  } as FormState
}

let root: Root | null = null
let form: ReturnType<typeof useForm>

beforeEach(() => {
  // The tooltip on a chip's × watches whether it is in view, which jsdom can't.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

/** The form's own handle, for changing its resource rows as the Resources array does. */
function Handle() {
  const handle = useForm()
  React.useEffect(() => {
    form = handle
  })
  return null
}

async function show(rows: Row[], picks: string[] | null, readOnly = false) {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const Picker = OutlineResourcePicker as unknown as React.FC<Record<string, unknown>>
  await act(async () =>
    root!.render(
      React.createElement(
        AppRouterContext,
        { value: router },
        React.createElement(
          AdminShell,
          { config },
          React.createElement(
            withChildren(Form as React.FC<{ children: React.ReactNode; initialState: FormState }>),
            { initialState: formState(rows, picks) },
            React.createElement(Picker, {
              path: PATH,
              readOnly,
              field: {
                name: 'resources',
                type: 'json',
                label: 'Resources',
                admin: { description: DESCRIPTION },
              },
            }),
            React.createElement(Handle),
          ),
        ),
      ),
    ),
  )
}

const chips = () =>
  [...document.querySelectorAll('.multi-value-label')].map((chip) => chip.textContent)
const struckThrough = () => [...document.querySelectorAll('s')].map((each) => each.textContent)
const picked = () => form.getDataByPath(PATH)

async function options() {
  const input = document.querySelector('input[role="combobox"]') as HTMLInputElement
  await act(async () => {
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  })
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')]
}

async function unpick(index: number) {
  await act(async () =>
    document.querySelectorAll<HTMLButtonElement>('.multi-value-remove')[index].click(),
  )
}

describe('an outline item’s resource picker', () => {
  it('lists the form’s resource rows by title, with 🔒 for teacher-only', async () => {
    await show([...ROWS, { id: 'new', title: '' }], null)
    expect((await options()).map((option) => option.textContent)).toEqual([
      'Chart',
      'Answers 🔒',
      'Video',
      'Resource 04',
    ])
    expect(document.body.textContent).toContain(DESCRIPTION)
  })

  it('shows picks as chips in the order picked, and offers the rest', async () => {
    await show(ROWS, ['r3', 'r1'])
    expect(chips()).toEqual(['Video', 'Chart'])
    const [answers, ...others] = await options()
    expect(others).toEqual([])
    await act(async () => answers.click())
    expect(picked()).toEqual(['r3', 'r1', 'r2'])
    expect(chips()).toEqual(['Video', 'Chart', 'Answers 🔒'])
  })

  it('unpicks one with its ×', async () => {
    await show(ROWS, ['r3', 'r1', 'r2'])
    await unpick(1)
    expect(picked()).toEqual(['r3', 'r2'])
  })

  it('picks a row added to the form since', async () => {
    await show(ROWS, ['r1'])
    await act(async () =>
      form.addFieldRow({
        path: 'resources',
        schemaPath: 'lesson-plans.resources',
        subFieldState: { id: state('r4'), title: state('Added'), teacherOnly: state(true) },
      }),
    )
    const added = (await options()).find((option) => option.textContent === 'Added 🔒')
    await act(async () => added!.click())
    expect(picked()).toEqual(['r1', 'r4'])
  })

  it('strikes through a pick whose row has been removed, keeping its place until the save', async () => {
    await show(ROWS, ['r3', 'r1', 'r2'])
    await act(async () => form.removeFieldRow({ path: 'resources', rowIndex: 0 }))
    expect(chips()).toEqual(['Video', 'Removed resource', 'Answers 🔒'])
    expect(struckThrough()).toEqual(['Removed resource'])
    expect(picked()).toEqual(['r3', 'r1', 'r2'])

    // It isn't offered, and it can be unpicked.
    expect(await options()).toEqual([])
    await unpick(1)
    expect(picked()).toEqual(['r3', 'r2'])
  })

  it('can’t be changed on a read-only form', async () => {
    await show(ROWS, ['r1'], true)
    expect(chips()).toEqual(['Chart'])
    expect(document.querySelector('input[role="combobox"]:not([disabled])')).toBeNull()
  })
})
