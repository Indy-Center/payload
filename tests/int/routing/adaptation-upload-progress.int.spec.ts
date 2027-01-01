import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { fieldOf } from '@/routing/adaptation/form'
import { lastProgress, serverStartedAt } from '@/routing/adaptation/progress'
import { openAdaptationUpload } from '@/routing/adaptation/screen'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { bundleOf, madeUpTables } from './nasr-bundle'

/** What a check or an upload leaves behind of how far it got, for the screen to show. */

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
  })
})

const send = (url: string, bytes: Uint8Array<ArrayBuffer>) => {
  const formData = new FormData()
  formData.append(fieldOf('nasr'), new File([bytes], 'bundle.zip'))
  return callEndpoint(payload, url, { method: 'post', token: null, user: editor, formData })
}

describe('the last attempt', () => {
  it('lists each step of a check that answered, with its time and memory', async () => {
    await send('/routing/adaptation-upload/check', bundleOf(madeUpTables()))

    const attempt = (await lastProgress(payload))!
    expect(attempt).toMatchObject({
      which: 'check',
      ended: 'answered',
      serverStartedAt: serverStartedAt(),
    })
    expect(attempt.steps.map(({ step }) => step)).toEqual([
      'receiving the files',
      expect.stringMatching(/^reading NASR CSV bundle \(\.zip\) \(\d+ bytes\)$/),
      'unpacking the bundle',
      'bundle: unzipping',
      'bundle: boundary',
      'bundle: fixes and navaids',
      'bundle: departure procedures',
      expect.stringMatching(/^bundle: which of \d+ fixes are in the area$/),
      'bundle: airways',
      'bundle: arrivals',
      'bundle: CDRs',
      'comparing with what is stored',
      'navigation data against what is stored',
      'airports against what is stored',
      'CDRs against what is stored',
      'answered',
    ])
    for (const { afterMs, memoryMb, heapMb } of attempt.steps) {
      expect(afterMs).toBeGreaterThanOrEqual(0)
      expect(memoryMb).toBeGreaterThan(0)
      expect(heapMb).toBeGreaterThan(0)
    }
  })

  it('is the upload once one follows, and is given to the screen', async () => {
    await send('/routing/adaptation-upload/check', bundleOf(madeUpTables()))
    await send('/routing/adaptation-upload', bundleOf(madeUpTables()))

    const opening = await openAdaptationUpload(payload, editor)
    expect(opening).toMatchObject({
      lastAttempt: { which: 'upload', ended: 'answered' },
      serverStartedAt: serverStartedAt(),
    })
  })

  it('ends refused, at the step that refused it', async () => {
    await send('/routing/adaptation-upload/check', bundleOf(madeUpTables(), ['DP_RTE.csv']))

    const attempt = (await lastProgress(payload))!
    expect(attempt.ended).toBe('refused')
    expect(attempt.steps.map(({ step }) => step).slice(-2)).toEqual([
      'bundle: unzipping',
      'refused',
    ])
  })
})
