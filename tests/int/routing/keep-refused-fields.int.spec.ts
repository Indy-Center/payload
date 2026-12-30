// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig, FormState } from 'payload'
import { Form, useField, useForm } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { KeepRefusedFields } from '@/components/admin/routing/KeepRefusedFields'
import { AdminShell } from '../courseware/modals'

/**
 * Payload's own form with three fields, whose save and form-state requests the test answers when it
 * likes: the order the answers come in is what loses a refusal's messages.
 */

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

const SAVE = 'http://localhost/api/examples'
const BAD_ROUTE = 'That is not a route.'
const NO_DEPARTURE = 'Give a departure.'

type StateRequest = { submitted?: boolean; answer: (state: FormState) => void }
let saves: ((response: Response) => void)[]
let stateRequests: StateRequest[]
let root: Root | null = null

beforeEach(() => {
  saves = []
  stateRequests = []
  // Payload's fields throttle their checks with a delay that goes negative, which Node warns about.
  const later = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (run: () => void, ms?: number) => later(run, Math.max(0, ms ?? 0)))
  // Anything but the save is Payload's admin asking for the account and its preferences.
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      url === SAVE
        ? new Promise<Response>((resolve) => saves.push(resolve))
        : Promise.resolve(Response.json({})),
    ),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function Field({ path }: { path: string }) {
  const { setValue, value, showError, errorMessage } = useField<string>({ path })
  return React.createElement(
    'div',
    { id: path },
    React.createElement('input', { value, onChange: setValue }),
    React.createElement('p', null, showError ? errorMessage : ''),
  )
}

function Save() {
  const { submit } = useForm()
  return React.createElement('button', { id: 'save', type: 'button', onClick: () => void submit() })
}

function show() {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const initialState: FormState = {
    route: { value: '', initialValue: '', valid: true },
    departure: { value: '', initialValue: '', valid: true },
    comment: { value: '', initialValue: '', valid: true },
  }
  act(() =>
    root!.render(
      React.createElement(
        AppRouterContext,
        { value: router },
        React.createElement(
          AdminShell,
          { config },
          React.createElement(
            Form,
            {
              action: SAVE,
              method: 'PATCH',
              // As Payload's edit view has it: only the server checks a save.
              disableValidationOnSubmit: true,
              initialState,
              onChange: [
                ({ submitted }: { submitted?: boolean }) =>
                  new Promise<FormState>((answer) => stateRequests.push({ submitted, answer })),
              ],
            },
            React.createElement(KeepRefusedFields),
            React.createElement(Field, { path: 'route' }),
            React.createElement(Field, { path: 'departure' }),
            React.createElement(Field, { path: 'comment' }),
            React.createElement(Save),
          ),
        ),
      ),
    ),
  )
}

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
/** Longer than Payload waits after a change before it asks for the form's state. */
const ASKED = 400

async function enter(path: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`#${path} input`)!
  // React hears a change only when the value is set past its own tracking of the input.
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function pressSave() {
  await act(async () => document.getElementById('save')!.click())
}

async function refuse(errors: Record<string, string>) {
  const refused = Object.entries(errors).map(([path, message]) => ({ path, message }))
  saves.shift()!(
    Response.json({ errors: [{ message: 'Invalid', data: { errors: refused } }] }, { status: 400 }),
  )
  await settle(50)
}

async function answerState(state: FormState) {
  stateRequests.shift()!.answer(state)
  await settle(50)
}

/** What a form-state request sent without validating answers: no field has a word against it. */
const UNCHECKED: FormState = { route: {}, departure: {}, comment: {} }
/** What one that validates answers while neither refused field has been corrected. */
const STILL_BAD: FormState = {
  route: { valid: false, errorMessage: BAD_ROUTE },
  departure: { valid: false, errorMessage: NO_DEPARTURE },
  comment: {},
}

const under = (path: string) => document.querySelector(`#${path} p`)?.textContent

/** Types a bad route, saves at once, and is refused before the form's state is answered. */
async function refusedAtOnce(errors: Record<string, string>) {
  show()
  await settle(50)
  await enter('route', 'AB CD')
  await pressSave()
  await settle(ASKED)
  expect(stateRequests.map(({ submitted }) => submitted)).toEqual([false])
  await refuse(errors)
}

describe("a refused save's messages", () => {
  it('stay under every field when an unchecked form state arrives after the refusal', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })
    expect(under('route')).toBe(BAD_ROUTE)

    await answerState(UNCHECKED)
    await settle(ASKED)

    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe(NO_DEPARTURE)
  })

  it('go once the form is edited and its state is checked', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })
    await answerState(UNCHECKED)

    await enter('route', '..OWEBO..NUSMM')
    await settle(ASKED)
    expect(stateRequests.map(({ submitted }) => submitted)).toEqual([true])
    await answerState({ route: {}, departure: { valid: false, errorMessage: NO_DEPARTURE } })

    expect(under('route')).toBe('')
    expect(under('departure')).toBe(NO_DEPARTURE)
  })

  it('stay when another field is edited just before the unchecked state arrives', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })

    await enter('comment', 'A note')
    await answerState(UNCHECKED)
    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe(NO_DEPARTURE)

    // Payload takes the edit as answered by that state, so it asks again only for the messages.
    await settle(ASKED)
    expect(stateRequests.map(({ submitted }) => submitted)).toEqual([true])
    await answerState(STILL_BAD)
    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe(NO_DEPARTURE)
  })

  it('stay when the unchecked state arrives after the edit has been asked about', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })

    await enter('comment', 'A note')
    await settle(ASKED)
    await answerState(UNCHECKED)
    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe(NO_DEPARTURE)

    expect(stateRequests.map(({ submitted }) => submitted)).toEqual([true])
    await answerState(STILL_BAD)
    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe(NO_DEPARTURE)
  })

  it('stay when two unchecked states arrive after the edit', async () => {
    show()
    await settle(50)
    await enter('route', 'AB')
    await settle(ASKED)
    // Waits its turn behind the first.
    await enter('route', 'AB CD')
    await settle(ASKED)
    await pressSave()
    await refuse({ route: BAD_ROUTE })

    await enter('comment', 'A note')
    await answerState(UNCHECKED)
    await settle(ASKED)
    expect(stateRequests.map(({ submitted }) => submitted)).toEqual([false])
    await answerState(UNCHECKED)
    expect(under('route')).toBe(BAD_ROUTE)

    expect(stateRequests.map(({ submitted }) => submitted)).toEqual([true])
    await answerState(STILL_BAD)
    expect(under('route')).toBe(BAD_ROUTE)
  })

  it('go from a field that an edit to another one has made valid', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })
    await answerState(UNCHECKED)

    await enter('comment', 'Makes the departure valid')
    const checked: FormState = { ...UNCHECKED, route: STILL_BAD.route }
    let answers = 0
    for (await settle(ASKED); stateRequests.length; await settle(ASKED)) {
      expect(++answers).toBeLessThan(5)
      await answerState(checked)
    }

    expect(under('route')).toBe(BAD_ROUTE)
    expect(under('departure')).toBe('')
  })

  it('go from a field corrected before a second refusal, and stay on the one refused again', async () => {
    await refusedAtOnce({ route: BAD_ROUTE, departure: NO_DEPARTURE })
    await answerState(UNCHECKED)

    await enter('route', '..OWEBO..NUSMM')
    await pressSave()
    await settle(ASKED)
    await refuse({ departure: NO_DEPARTURE })
    await answerState({ route: {}, departure: { valid: false, errorMessage: NO_DEPARTURE } })

    expect(under('route')).toBe('')
    expect(under('departure')).toBe(NO_DEPARTURE)
  })
})
