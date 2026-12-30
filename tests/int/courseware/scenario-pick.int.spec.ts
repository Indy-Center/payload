// @vitest-environment jsdom
import React, { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig, FormState } from 'payload'
import { DocumentInfoProvider, Form, useForm, useFormFields } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ScenarioPick } from '@/components/admin/courses/ScenarioPick'
import { AdminShell, withChildren } from './modals'

/**
 * "Add event" in Payload's own form, whose form-state requests the test answers when it likes: a row
 * stays grey until an answer to a request that had it, whatever order the answers come in.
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

const DocumentInfo = withChildren(DocumentInfoProvider)

const PICK = {
  id: 'example-pick',
  airportCode: 'CMH',
  studentPosition: null,
  removed: false,
  aircraft: [
    {
      vnasId: 'example-aircraft-a',
      callsign: 'EXA777',
      aircraftType: 'B738',
      difficulty: 'easy',
      start: null,
      presetCommands: [],
      flightPlan: null,
      removed: false,
    },
  ],
}

type StateRequest = { asked: FormState; answer: (state: FormState | undefined) => void }
let stateRequests: StateRequest[]
let form: ReturnType<typeof useForm>
let root: Root | null = null

beforeEach(() => {
  stateRequests = []
  onceAdded = null
  // Payload's fields throttle their checks with a delay that goes negative, which Node warns about.
  const later = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (run: () => void, ms?: number) => later(run, Math.max(0, ms ?? 0)))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(String(url).includes('/atctrainer-scenarios/') ? PICK : {}),
    ),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

/** Called once a row is drawn loading, after the panel's own effects and before the next render. */
let onceAdded: (() => void) | null

function Hold() {
  const handle = useForm()
  const added = useFormFields(([fields]) => fields.events?.rows?.length)
  useEffect(() => {
    form = handle
  })
  useEffect(() => {
    if (!added) return
    onceAdded?.()
    onceAdded = null
  }, [added])
  return null
}

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
/** Longer than Payload waits after a change before it asks for the form's state. */
const ASKED = 400

async function show() {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const state = (value: unknown) => ({ value, initialValue: value, valid: true })
  const initialState = {
    atctrainerScenario: state(PICK.id),
    pickPanel: { valid: true },
    description: state(''),
    events: { ...state(0), rows: [] },
  } as FormState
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
            {
              hasSavePermission: true,
              initialData: {},
              initialState,
              isLocked: false,
              currentEditor: null as never,
              lastUpdateTime: 0,
              hasPublishedDoc: false,
              mostRecentVersionIsAutosaved: false,
              unpublishedVersionCount: 0,
              versionCount: 0,
            },
            React.createElement(
              Form,
              {
                initialState,
                onChange: [
                  ({ formState }: { formState: FormState }) =>
                    new Promise<FormState>((answer) =>
                      stateRequests.push({
                        asked: formState,
                        answer: answer as StateRequest['answer'],
                      }),
                    ),
                ],
              },
              React.createElement(ScenarioPick, {
                path: 'pickPanel',
                field: { name: 'pickPanel', type: 'ui', admin: {} },
              }),
              React.createElement(Hold),
            ),
          ),
        ),
      ),
    ),
  )
  await settle(50)
}

/** An edit elsewhere in the form, which has it ask for its state. */
const edit = (value: string) =>
  act(async () => {
    form.dispatchFields({ type: 'UPDATE', path: 'description', value })
    form.setModified(true)
  })

const pressAddEvent = () =>
  act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Add event: EXA777"]')!.click(),
  )

/** Answers the oldest request as Payload does: every field it was asked about, its rows drawn. */
async function answerState() {
  giveAnswer()
  await settle(20)
}

function giveAnswer() {
  const { asked, answer } = stateRequests.shift()!
  answer({
    ...Object.fromEntries(Object.keys(asked).map((path) => [path, {}])),
    events: {
      value: asked.events.rows!.length,
      rows: asked.events.rows!.map(({ id }) => ({ id, isLoading: false })),
    },
  } as FormState)
}

const loading = () => form.getField('events').rows!.map(({ isLoading }) => isLoading)
const rowsAsked = () => stateRequests.map(({ asked }) => asked.events.rows!.length)

describe('"Add event" in a scenario\'s panel', () => {
  it('has its row asked for when an answer from before it arrives just after it', async () => {
    await show()
    await edit('Changed')
    await settle(ASKED)
    expect(rowsAsked()).toEqual([0])

    await pressAddEvent()
    await answerState()
    expect(loading()).toEqual([true])

    await settle(ASKED)
    expect(rowsAsked()).toEqual([1])
    await answerState()
    expect(loading()).toEqual([false])
    expect(form.getField('events.0.callsign').value).toBe('EXA777')
  })

  it('has its row asked for when that answer arrives before the row is drawn again', async () => {
    await show()
    await edit('Changed')
    await settle(ASKED)

    onceAdded = giveAnswer
    await pressAddEvent()
    await settle(20)
    expect(stateRequests).toEqual([])
    expect(loading()).toEqual([true])

    await settle(ASKED)
    expect(rowsAsked()).toEqual([1])
    await answerState()
    expect(loading()).toEqual([false])
  })

  it('has each of two rows asked for when an answer comes just after each', async () => {
    await show()
    await edit('Changed')
    await settle(ASKED)

    await pressAddEvent()
    await answerState()
    await settle(ASKED)
    await pressAddEvent()
    await answerState()
    expect(loading()).toEqual([false, true])

    await settle(ASKED)
    expect(rowsAsked()).toEqual([2])
    await answerState()
    expect(loading()).toEqual([false, false])
  })

  it('has its row asked for once when nothing else is on its way, and then leaves the form be', async () => {
    await show()
    await pressAddEvent()
    await settle(ASKED)
    expect(rowsAsked()).toEqual([1])

    await answerState()
    expect(loading()).toEqual([false])
    await settle(ASKED)
    expect(stateRequests).toEqual([])
  })

  it('does not ask again and again for a row the server gives no answer to', async () => {
    await show()
    await pressAddEvent()
    await settle(ASKED)
    stateRequests.shift()!.answer(undefined)
    await settle(ASKED)
    expect(stateRequests).toEqual([])
  })
})
