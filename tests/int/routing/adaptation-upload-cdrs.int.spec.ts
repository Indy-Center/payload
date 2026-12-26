import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { NO_CDRS_MESSAGE, NOT_CDR_FILE_MESSAGE } from '@/routing/adaptation/cdrs'
import {
  NOT_ALLOWED_MESSAGE,
  type AdaptationReport,
  type RecordReport,
} from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { listOf, stubList } from './ourairports'

/** `codedswap_db.csv` through the adaptation upload's two endpoints, with made-up rows. */

let payload: Payload
let editor: User
/** The fixtures' texts, by file name. */
const texts: Record<string, string> = {}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
  for (const name of [
    'accriteria-first.xml',
    'adar-first.xml',
    'adr-first.xml',
    'airport-first.xml',
    'airway-first.xml',
    'cdrs-first.csv',
    'cdrs-wrong-header.csv',
    'dp-first.xml',
    'fix-first.xml',
    'ierrcriteria.xml',
  ]) {
    texts[name] = await readFile(path.join(fixtures, name), 'utf8')
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  // These tests are not about the OurAirports lookup: its list has no airports in it.
  stubList(listOf([]))
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['routing:editor'] },
  })
})

/** The text of each file sent, under its file name. */
type Sent = Record<string, string>

const send = (url: string, sent: Sent, user: User | null) => {
  const formData = new FormData()
  for (const [name, text] of Object.entries(sent)) {
    const type = name.endsWith('.csv') ? 'text/csv' : 'text/xml'
    formData.append(name, new File([text], name, { type }))
  }
  return callEndpoint(payload, url, {
    method: 'post',
    token: null,
    user: user ?? undefined,
    formData,
  })
}
const check = (sent: Sent, user: User | null = editor) =>
  send('/routing/adaptation-upload/check', sent, user)
const upload = (sent: Sent, user: User | null = editor) =>
  send('/routing/adaptation-upload', sent, user)

const filesOf = (answer: { body: unknown }) => (answer.body as AdaptationReport).files
const cdrsOf = (answer: { body: unknown }) => filesOf(answer).cdrs!

const records = (counts: Partial<RecordReport>): RecordReport => ({
  added: 0,
  changed: [],
  unchanged: 0,
  editedByHand: [],
  removed: [],
  skipped: 2,
  ...counts,
})

/** `text` with `from` replaced, failing where it isn't there to replace. */
function changed(text: string, from: string | RegExp, to: string) {
  const result = text.replace(from, to)
  if (result === text) throw new Error(`Nothing to replace: ${from}`)
  return result
}

const first = () => ({ 'codedswap_db.csv': texts['cdrs-first.csv'] })

/** The first file with one route changed, one new and one gone. */
const second = () => ({
  'codedswap_db.csv': changed(
    changed(texts['cdrs-first.csv'], 'Q998', 'Q997'),
    /XAAXBBQ4.*\n/,
    'XAAXBBQ5,KIND,KXDD,QQQQQ,KIND QQQQQ KXDD,ZID,ZXD,ZID ZXD,N,,1\n',
  ),
})

async function cdrs() {
  const { docs } = await payload.find({
    collection: 'cdrs',
    sort: 'code',
    depth: 0,
    pagination: false,
  })
  return docs
}
const record = async () =>
  (await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })).cdrs ?? {}

describe('uploading codedswap_db.csv', () => {
  it('checks without writing, then writes every field of the ZID departures', async () => {
    const checked = await check(first())

    expect(checked.status).toBe(200)
    expect(cdrsOf(checked)).toEqual({
      release: { version: null, date: null },
      records: records({ added: 3 }),
    })
    expect(await cdrs()).toEqual([])
    expect((await record()).uploadedAt ?? null).toBeNull()

    const uploaded = await upload(first())

    expect(uploaded.status).toBe(200)
    expect(cdrsOf(uploaded)).toEqual(cdrsOf(checked))
    const stored = await cdrs()
    expect(stored.map(({ id: _id, createdAt: _c, updatedAt: _u, ...fields }) => fields)).toEqual([
      {
        code: 'XAAXBBQ1',
        origin: 'KXAA',
        destination: 'KXBB',
        departureFix: 'IIIII',
        routeString: 'KXAA IIIII Q998 JJJJJ KXBB',
        departureCenter: 'ZID',
        arrivalCenter: 'ZXB',
        traversedCenters: 'ZID ZXB',
        coordinationRequired: true,
        play: 'EXAMPLE PLAY',
        navEquipment: 3,
      },
      {
        code: 'XAAXBBQ3',
        origin: 'KCMH',
        destination: 'KXBB',
        departureFix: 'LLLLL',
        routeString: 'KCMH LLLLL,MMMMM KXBB',
        departureCenter: 'ZID',
        arrivalCenter: 'ZXB',
        traversedCenters: 'ZID ZXB',
        coordinationRequired: false,
        play: 'MADE UP, PLAY',
        navEquipment: 2,
      },
      {
        code: 'XAAXBBQ4',
        origin: 'KCVG',
        destination: 'KXCC',
        departureFix: null,
        routeString: 'KCVG NNNNN KXCC',
        departureCenter: 'ZID',
        arrivalCenter: 'ZXC',
        traversedCenters: 'ZID ZXC',
        coordinationRequired: false,
        play: null,
        navEquipment: null,
      },
    ])
  })

  it('records when and by whom, with no release', async () => {
    const before = Date.now()

    await upload(first())

    const stored = await record()
    expect(stored.releaseVersion ?? null).toBeNull()
    expect(stored.releaseDate ?? null).toBeNull()
    expect(stored.uploadedBy).toBe(editor.id)
    expect(Date.parse(stored.uploadedAt!)).toBeGreaterThanOrEqual(before)
  })

  it('writes nothing but the Global when the same file comes again', async () => {
    await upload(first())
    const stored = await cdrs()
    const uploadedAt = (await record()).uploadedAt!

    const again = await upload(first())

    expect(cdrsOf(again).records).toEqual(records({ unchanged: 3 }))
    expect(await cdrs()).toEqual(stored)
    expect(Date.parse((await record()).uploadedAt!)).toBeGreaterThan(Date.parse(uploadedAt))
  })

  it('changes, adds and removes what a later file does, leaving the rest', async () => {
    await upload(first())
    const untouched = (await cdrs()).find(({ code }) => code === 'XAAXBBQ3')
    const expected = records({
      added: 1,
      changed: ['XAAXBBQ1'],
      unchanged: 1,
      removed: ['XAAXBBQ4'],
    })

    const checked = await check(second())
    expect(cdrsOf(checked).records).toEqual(expected)
    expect((await cdrs()).map(({ code }) => code)).toEqual(['XAAXBBQ1', 'XAAXBBQ3', 'XAAXBBQ4'])

    const uploaded = await upload(second())

    expect(cdrsOf(uploaded).records).toEqual(expected)
    const stored = await cdrs()
    expect(stored.map(({ code }) => code)).toEqual(['XAAXBBQ1', 'XAAXBBQ3', 'XAAXBBQ5'])
    expect(stored[0].routeString).toBe('KXAA IIIII Q997 JJJJJ KXBB')
    expect(stored[1]).toEqual(untouched)
  })

  it('reads a file with a byte-order mark', async () => {
    const uploaded = await upload({ 'codedswap_db.csv': `\uFEFF${texts['cdrs-first.csv']}` })

    expect(uploaded.status).toBe(200)
    expect(cdrsOf(uploaded).records.added).toBe(3)
  })

  it.each([
    ['another header', () => texts['cdrs-wrong-header.csv'], NOT_CDR_FILE_MESSAGE],
    [
      'no route departing ZID',
      () => texts['cdrs-first.csv'].replaceAll(',ZID,', ',ZXA,'),
      NO_CDRS_MESSAGE,
    ],
  ])('refuses a file with %s, writing nothing', async (_name, text, message) => {
    await upload(first())
    const stored = await cdrs()
    const before = await record()
    // A good file sent with it is not written either.
    const sent = { 'ACCriteria.xml': texts['accriteria-first.xml'], 'codedswap_db.csv': text() }

    for (const answer of [await check(sent), await upload(sent)]) {
      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ errors: [{ message }] })
    }
    expect(await cdrs()).toEqual(stored)
    expect(await record()).toEqual(before)
    expect((await payload.count({ collection: 'aircraft-classes' })).totalDocs).toBe(0)
  })

  it('takes the file with every XML file in one upload', async () => {
    const sent = {
      'Airport.xml': texts['airport-first.xml'],
      'ACCriteria.xml': texts['accriteria-first.xml'],
      'IERRCriteria.xml': texts['ierrcriteria.xml'],
      'ADAR.xml': texts['adar-first.xml'],
      'ADR.xml': texts['adr-first.xml'],
      'DP.xml': texts['dp-first.xml'],
      'Airway.xml': texts['airway-first.xml'],
      'Fix.xml': texts['fix-first.xml'],
      ...first(),
    }
    const keys = [
      'airport',
      'accriteria',
      'ierrcriteria',
      'adar',
      'adr',
      'dp',
      'airway',
      'fix',
      'cdrs',
    ] as const
    const recorded = async () => {
      const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
      return keys.filter((key) => global[key]?.uploadedAt)
    }

    const checked = await check(sent)
    expect(checked.status).toBe(200)
    expect(Object.keys(filesOf(checked))).toEqual(keys)
    expect(await recorded()).toEqual([])

    const uploaded = await upload(sent)

    expect(uploaded.status).toBe(200)
    expect(Object.keys(filesOf(uploaded))).toEqual(keys)
    expect(await cdrs()).toHaveLength(3)
    for (const collection of [
      'airports',
      'aircraft-classes',
      'nav-criteria',
      'routes',
      'adrs',
      'departure-procedures',
      'airways',
      'fixes',
    ] as const) {
      const { totalDocs } = await payload.count({ collection })
      expect(totalDocs, collection).toBeGreaterThan(0)
    }
    expect(await recorded()).toEqual(keys)
  })

  it('refuses anyone but a routing editor', async () => {
    const other = await payload.create({
      collection: 'users',
      data: { email: 'other@example.com', password: 'example-password', roles: [] },
    })

    for (const user of [other, null]) {
      for (const answer of [await check(first(), user), await upload(first(), user)]) {
        expect(answer.status).toBe(403)
        expect(answer.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
      }
    }
    expect(await cdrs()).toEqual([])
  })
})
