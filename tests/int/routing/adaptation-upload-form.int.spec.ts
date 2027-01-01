// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientConfig } from 'payload'
import { ConfigProvider } from '@payloadcms/ui'
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { AdaptationUploadForm } from '@/components/admin/routing/AdaptationUploadForm'
import { NASR_FILES, type AdaptationReport } from '@/routing/adaptation/form'
import { notTheBundle, slimZip } from '@/routing/adaptation/slim-zip'
import { bundleOf, madeUpTables } from './nasr-bundle'

/**
 * The adaptation upload form in the browser: Upload waits for a Check of the same files, the
 * check's report is the confirmation, and the endpoints' refusals show as they are.
 */

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const config = {
  collections: [],
  globals: [],
  serverURL: '',
  routes: { admin: '/admin', api: '/api' },
} as unknown as ClientConfig

const nowhere = () => {}
const router: AppRouterInstance = {
  back: nowhere,
  forward: nowhere,
  refresh: vi.fn(),
  push: nowhere,
  replace: nowhere,
  prefetch: nowhere,
  bfcacheId: 'test',
}

/** Each request: where it went, and the file names its form carried. */
let sent: { url: string; files: string[] }[] = []
/** The form of the last request. */
let lastForm: FormData | null = null
let answer: (url: string) => Response
let root: Root | null = null

const report = (dryRun: boolean): AdaptationReport => ({
  dryRun,
  files: {
    accriteria: {
      release: { version: 't101a101', date: '2027-01-15' },
      records: {
        added: ['NATP'],
        changed: ['NATJ', 'NATK'],
        unchanged: [],
        editedByHand: ['NATJ'],
        skipped: 4,
      },
    },
  },
})

beforeEach(() => {
  sent = []
  answer = (url) => Response.json(report(url.endsWith('/check')))
  vi.mocked(router.refresh).mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const form = init?.body as FormData
      sent.push({ url, files: [...form.keys()] })
      lastForm = form
      return answer(url)
    }),
  )
  const container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  const WithConfig = ConfigProvider as React.FC<{
    config: ClientConfig
    children?: React.ReactNode
  }>
  act(() =>
    root!.render(
      React.createElement(
        AppRouterContext,
        { value: router },
        React.createElement(WithConfig, { config }, React.createElement(AdaptationUploadForm)),
      ),
    ),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function button(name: string) {
  const found = [...document.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  )
  if (!found) throw new Error(`No button "${name}"`)
  return found
}
const press = async (name: string) => act(async () => button(name).click())

function choose(name: string, content: string | Uint8Array<ArrayBuffer> = '<ACCriteria_Records/>') {
  const input = document.querySelector<HTMLInputElement>(`input[type="file"][name="${name}"]`)
  if (!input) throw new Error(`No input for ${name}`)
  const file = new File([content], name, { type: 'text/xml' })
  // jsdom's File can't be read; a browser's can. Bytes are read through Node's Blob; text is left
  // unreadable.
  if (typeof content !== 'string') {
    const readable = new NodeBlob([content])
    Object.defineProperty(file, 'slice', {
      value: (from?: number, to?: number) => readable.slice(from, to),
    })
  }
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const reportText = () => document.querySelector('.adaptation-upload__report')?.textContent ?? ''
const lines = () =>
  [...document.querySelectorAll('.adaptation-upload__file-report p')].map((p) => p.textContent)

describe('the adaptation upload form', () => {
  it('has one optional file input for each file, airports first', () => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')]
    expect(inputs.map((input) => [input.name, input.required])).toEqual([
      ['Airport.xml', false],
      ['ACCriteria.xml', false],
      ['IERRCriteria.xml', false],
      ['ADAR.xml', false],
      ['ADR.xml', false],
      ['NASR CSV bundle (.zip)', false],
      ['codedswap_db.csv', false],
    ])
    expect(inputs.map((input) => input.accept)).toEqual([
      ...Array(5).fill('.xml,text/xml,application/xml'),
      '.zip,application/zip',
      '.csv,text/csv',
    ])
  })

  it('lists a file’s notes under its counts, and nothing where there are none', async () => {
    const records = {
      added: ['FAKE1', 'FAKE2'],
      changed: [],
      unchanged: [],
      editedByHand: [],
      removed: [],
      skipped: 0,
    }
    const release = { version: null, date: null }
    const notes = ['The first made-up note.', 'The second made-up note.']
    answer = () =>
      Response.json({
        dryRun: true,
        files: { adar: { release, records }, adr: { release, records, notes } },
      })
    choose('ADR.xml', '<ADR_Records/>')
    await press('Check')

    const part = document.querySelector('[data-file="ADR.xml"]')!
    expect([...part.querySelectorAll('li')].map((item) => item.textContent)).toEqual(notes)
    expect(part.lastElementChild?.tagName).toBe('UL')
    expect([...part.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Release unknown',
      'Added: 2 (FAKE1, FAKE2)',
      'Changed: 0',
      'Unchanged: 0',
      'Removed: 0',
    ])
    expect(document.querySelector('[data-file="ADAR.xml"] ul')).toBeNull()
  })

  it('counts a file’s records that the v1 reads leave out, and why', async () => {
    const records = { added: 3, changed: 0, unchanged: 0, editedByHand: [], skipped: 0 }
    const release = { version: null, date: null }
    const leftOut = [
      { reason: 'One made-up reason', count: 2 },
      { reason: 'Another', count: 1 },
    ]
    answer = () => Response.json({ dryRun: true, files: { adar: { release, records, leftOut } } })
    choose('ADAR.xml', '<ADAR_Records/>')
    await press('Check')

    const part = document.querySelector('[data-file="ADAR.xml"]')!
    expect([...part.querySelectorAll('p')].at(-1)?.textContent).toBe(
      'Stored, and left out of ICT’s v1 reads: 3',
    )
    expect([...part.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'One made-up reason: 2',
      'Another: 1',
    ])
  })

  it('reports airports by count, with codes only for those changed', async () => {
    answer = () =>
      Response.json({
        dryRun: true,
        files: {
          airport: {
            release: { version: 'a1', date: '2027-01-15' },
            records: { added: 12, changed: ['KCMH'], unchanged: 30, editedByHand: [], skipped: 7 },
          },
        },
      })
    choose('Airport.xml', '<Airport_Records/>')
    await press('Check')

    expect(lines()).toEqual([
      'Release a1, 2027-01-15',
      'Added: 12',
      'Changed: 1 (KCMH)',
      'Unchanged: 30',
      'Skipped: 7',
    ])
  })

  it('sends the NASR bundle as a zip of only the files the CMS reads', async () => {
    const bundle = bundleOf(madeUpTables())
    choose('NASR CSV bundle (.zip)', bundle)
    await press('Check')

    const file = lastForm!.get('NASR CSV bundle (.zip)') as File
    expect(file.name).toBe('NASR CSV bundle (.zip)')
    const slim = await slimZip(new NodeBlob([bundle]) as unknown as Blob, NASR_FILES)
    expect(file.size).toBe('zip' in slim && slim.zip.length)
    expect(file.size).toBeLessThan(bundle.length)
  })

  it('says a file is not the bundle without sending it, and sends nothing else', async () => {
    choose('ACCriteria.xml')
    choose('NASR CSV bundle (.zip)', new TextEncoder().encode('made up'))
    await press('Check')

    expect(sent).toEqual([])
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      notTheBundle('FIX_BASE.csv'),
    )
    expect(button('Check').disabled).toBe(false)
    expect(button('Upload').disabled).toBe(true)
  })

  it('reports the NASR bundle in parts, fixes and arrivals by count alone, airports last', async () => {
    const counted = { added: 4, changed: 0, unchanged: 0, editedByHand: [], removed: 0, skipped: 8 }
    const listed = { ...counted, added: 1, changed: ['WXDEP1'], removed: ['WXDEP2'], skipped: 2 }
    answer = () =>
      Response.json({
        dryRun: true,
        files: {
          nasr: {
            release: { version: null, date: '2027-01-14' },
            fixes: { records: counted },
            airways: { records: { ...listed, changed: [], removed: [] } },
            departureProcedures: { records: listed, notes: ['A made-up note.'] },
            arrivalProcedures: { records: { ...counted, added: 2, skipped: 1 } },
            airports: { updated: 5, switchedOn: null, notShown: ['KXAA', 'XB1'] },
          },
        },
      })
    choose('NASR CSV bundle (.zip)', bundleOf(madeUpTables()))
    await press('Check')

    const parts = [...document.querySelectorAll('[data-file]')]
    expect(parts.map((part) => part.getAttribute('data-file'))).toEqual([
      'Fixes',
      'Airways',
      'Departure procedures',
      'Arrival procedures',
      'Airports',
    ])
    expect([...parts[4].children].map((child) => child.textContent)).toEqual([
      'Airports',
      'Airports: 5 kinds and uses updated',
      'Public-use airports in ZID not shown to pilots: KXAA, XB1.',
    ])
    // The whole text, so that nothing shows outside the lines.
    expect([...parts[0].children].map((child) => child.textContent)).toEqual([
      'Fixes',
      'Release 2027-01-14',
      'Added: 4',
      'Changed: 0',
      'Unchanged: 0',
      'Removed: 0',
      'Skipped: 8',
    ])
    expect(parts[0].textContent).toBe(
      'FixesRelease 2027-01-14Added: 4Changed: 0Unchanged: 0Removed: 0Skipped: 8',
    )
    expect([...parts[2].children].map((child) => child.textContent)).toEqual([
      'Departure procedures',
      'Release 2027-01-14',
      'Added: 1',
      'Changed: 1 (WXDEP1)',
      'Unchanged: 0',
      'Removed: 1 (WXDEP2)',
      'Skipped: 2',
      'A made-up note.',
    ])
    expect(parts[3].textContent).toBe(
      'Arrival proceduresRelease 2027-01-14Added: 2Changed: 0Unchanged: 0Removed: 0Skipped: 1',
    )
  })

  it('offers Upload only after a Check, and shows the check’s report as the confirmation', async () => {
    expect(button('Upload').disabled).toBe(true)
    choose('ACCriteria.xml')
    expect(button('Upload').disabled).toBe(true)

    await press('Check')

    expect(sent).toEqual([
      { url: '/api/routing/adaptation-upload/check', files: ['ACCriteria.xml'] },
    ])
    expect(button('Upload').disabled).toBe(false)
    expect(reportText()).toContain('Check: nothing written yet')
    expect(lines()).toEqual([
      'Release t101a101, 2027-01-15',
      'Added: 1 (NATP)',
      'Changed: 2 (NATJ, NATK)',
      'Unchanged: 0',
      'Edited by hand, will be overwritten: 1 (NATJ)',
      'Skipped: 4',
    ])

    await press('Upload')

    expect(sent[1]).toEqual({ url: '/api/routing/adaptation-upload', files: ['ACCriteria.xml'] })
    expect(reportText()).toContain('Uploaded')
    expect(router.refresh).toHaveBeenCalledOnce()
    // A new upload needs a new check.
    expect(button('Upload').disabled).toBe(true)
  })

  it('drops the check when the file changes, so Upload waits for another', async () => {
    choose('ACCriteria.xml')
    await press('Check')
    expect(button('Upload').disabled).toBe(false)

    choose('ACCriteria.xml', '<ACCriteria_Records><other/></ACCriteria_Records>')

    expect(button('Upload').disabled).toBe(true)
    expect(reportText()).toBe('')
  })

  it('says the release is unknown when the file gives none', async () => {
    answer = () =>
      Response.json({
        dryRun: true,
        files: {
          accriteria: {
            release: { version: null, date: null },
            records: { added: [], changed: [], unchanged: [], editedByHand: [], skipped: 0 },
          },
        },
      })
    choose('ACCriteria.xml')
    await press('Check')

    expect(lines()).toEqual([
      'Release unknown',
      'Added: 0',
      'Changed: 0',
      'Unchanged: 0',
      'Skipped: 0',
    ])
  })

  it('shows a refusal as the endpoint words it, and keeps Upload off', async () => {
    answer = () =>
      Response.json(
        {
          errors: [
            { message: "That isn't an ACCriteria file: its root element is <Airport_Records>." },
          ],
        },
        { status: 400 },
      )
    choose('ACCriteria.xml')
    await press('Check')

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Nothing was written:That isn't an ACCriteria file: its root element is <Airport_Records>.",
    )
    expect(button('Upload').disabled).toBe(true)
  })

  it('sends no file when none is chosen, and shows the refusal', async () => {
    answer = () =>
      Response.json({ errors: [{ message: 'Choose at least one file.' }] }, { status: 400 })

    await press('Check')

    expect(sent).toEqual([{ url: '/api/routing/adaptation-upload/check', files: [] }])
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Choose at least one file.',
    )
  })
})
