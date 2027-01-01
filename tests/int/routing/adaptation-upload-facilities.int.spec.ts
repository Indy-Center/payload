import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Airport, User } from '@/payload-types'
import {
  airportLines,
  type AdaptationReport,
  type NasrAirportsReport,
} from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { bundleOf, madeUpTables } from './nasr-bundle'
import { listOf, stubList } from './ourairports'

/**
 * What the NASR bundle says of the airports the CMS holds: their kind and use, and which are first
 * shown to pilots. Every upload runs as a routing editor, who may write none of the three by hand.
 */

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

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A made-up facility: its FAA id, ICAO id, site type and use. */
type Facility = [faa: string, icao: string, site: string, use: string]

/** The made-up bundle with these facilities in `APT_BASE.csv`, and no others. */
function bundle(facilities: Facility[]) {
  const tables = madeUpTables()
  tables['APT_BASE.csv'] = facilities.map(([ARPT_ID, ICAO_ID, SITE_TYPE_CODE, use]) => ({
    ARPT_ID,
    ICAO_ID,
    SITE_TYPE_CODE,
    FACILITY_USE_CODE: use,
    LAT_DECIMAL: 11,
    LONG_DECIMAL: 21,
  }))
  return bundleOf(tables)
}

async function send(url: string, facilities: Facility[], xml: Record<string, string> = {}) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(xml)) formData.append(name, new File([text], name))
  formData.append('NASR CSV bundle (.zip)', new File([bundle(facilities)], 'bundle.zip'))
  const answer = await callEndpoint(payload, url, {
    method: 'post',
    token: null,
    user: editor,
    formData,
  })
  expect(answer.body.errors).toBeUndefined()
  return (answer.body as AdaptationReport).files.nasr!.airports
}
const check = (facilities: Facility[], xml?: Record<string, string>) =>
  send('/routing/adaptation-upload/check', facilities, xml)
const upload = (facilities: Facility[], xml?: Record<string, string>) =>
  send('/routing/adaptation-upload', facilities, xml)

const airport = (data: Partial<Airport>) => payload.create({ collection: 'airports', data })
const airports = async () =>
  (await payload.find({ collection: 'airports', sort: 'code', pagination: false, depth: 0 })).docs
/** Each stored airport's kind and use, by code. */
const facilities = async () =>
  Object.fromEntries(
    (await airports()).map(({ code, facilityKind, publicUse }) => [
      code,
      [facilityKind, publicUse],
    ]),
  )
/** The codes of the airports shown to pilots. */
const shown = async () =>
  (await airports()).flatMap(({ code, showToPilots }) => (showToPilots ? [code] : []))
const switchedOnAt = async () =>
  (await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })).pilotAirportsSwitchedOn ?? null

describe('kind and use', () => {
  it('are stored from the two codes, an unknown kind as none', async () => {
    for (const faa of ['XA1', 'XA2', 'XA3', 'XA4', 'XA5', 'XA6', 'XA7']) await airport({ faa })
    const file: Facility[] = [
      ['XA1', '', 'A', 'PU'],
      ['XA2', '', 'H', 'PR'],
      ['XA3', '', 'S', 'PU'],
      ['XA4', '', 'C', 'PR'],
      ['XA5', '', 'G', 'PR'],
      ['XA6', '', 'U', 'PR'],
      ['XA7', '', 'Q', ''],
    ]

    expect((await check(file)).updated).toBe(7)
    expect(Object.values(await facilities())).toEqual(Array(7).fill([null, null]))

    expect((await upload(file)).updated).toBe(7)
    expect(await facilities()).toEqual({
      XA1: ['airport', true],
      XA2: ['heliport', false],
      XA3: ['seaplane-base', true],
      XA4: ['balloonport', false],
      XA5: ['gliderport', false],
      XA6: ['ultralight', false],
      XA7: [null, false],
    })
  })

  it('are matched on the FAA identifier, else on the ICAO one', async () => {
    await airport({ icao: 'KXAA' })
    await airport({ faa: 'XBB', icao: 'KXBB' })
    await upload([
      ['XAA', 'KXAA', 'A', 'PU'],
      ['XBB', '', 'H', 'PR'],
      ['XCC', 'KXBB', 'A', 'PU'],
    ])

    expect(await facilities()).toEqual({ KXAA: ['airport', true], KXBB: ['heliport', false] })
    // The bundle makes no airport of its own.
    expect(await airports()).toHaveLength(2)
  })

  it('stay as they were on an airport the file does not have', async () => {
    await airport({ faa: 'XZZ', facilityKind: 'gliderport', publicUse: true })
    expect((await upload([['XAA', '', 'A', 'PU']])).updated).toBe(0)
    expect(await facilities()).toEqual({ XZZ: ['gliderport', true] })
  })

  it('leave the rest of the airport, its edited mark included, and write only what changed', async () => {
    const edited = await airport({ faa: 'XAA', name: 'Example Field', editedSinceUpload: true })
    await airport({ faa: 'XBB', editors: ['1000009'], city: 'Exampleton' })
    const file: Facility[] = [
      ['XAA', '', 'A', 'PR'],
      ['XBB', '', 'A', 'PR'],
    ]
    await upload(file)

    const stored = await airports()
    expect(stored).toMatchObject([
      { faa: 'XAA', name: 'Example Field', editedSinceUpload: true },
      { faa: 'XBB', editors: ['1000009'], city: 'Exampleton', editedSinceUpload: false },
    ])
    // A form opened before the upload is out of date, so its save must be refused.
    expect(stored[0].updatedAt > edited.updatedAt).toBe(true)

    file[1][2] = 'H'
    expect((await upload(file)).updated).toBe(1)
    const [first, second] = await airports()
    expect(first).toEqual(stored[0])
    expect(second.facilityKind).toBe('heliport')
  })
})

describe('the first switch-on', () => {
  const ZID = { artcc: 'ZID' }

  it('shows pilots ZID’s public-use airports with an FAA identifier, whatever each held', async () => {
    await airport({ ...ZID, faa: 'XAA' })
    await airport({ ...ZID, faa: 'XAB', showToPilots: true })
    await airport({ ...ZID, faa: 'XHE' })
    await airport({ ...ZID, faa: 'XPR' })
    await airport({ ...ZID, icao: 'KXNF' })
    await airport({ artcc: 'ZOB', faa: 'XOB' })
    const file: Facility[] = [
      ['XAA', '', 'A', 'PU'],
      ['XAB', '', 'A', 'PU'],
      ['XHE', '', 'H', 'PU'],
      ['XPR', '', 'A', 'PR'],
      ['XNF', 'KXNF', 'A', 'PU'],
      ['XOB', '', 'A', 'PU'],
    ]
    const report: NasrAirportsReport = { updated: 6, switchedOn: 2, notShown: [] }
    expect(airportLines(report)).toEqual([
      'Airports: 6 kinds and uses updated',
      'Shown to pilots: 2 airports switched on.',
    ])

    expect(await check(file)).toEqual(report)
    expect(await shown()).toEqual(['XAB'])
    expect(await switchedOnAt()).toBeNull()

    expect(await upload(file)).toEqual(report)
    expect(await shown()).toEqual(['XAA', 'XAB'])
    expect(await switchedOnAt()).toEqual(expect.any(String))
    expect((await airports()).every(({ editedSinceUpload }) => !editedSinceUpload)).toBe(true)
  })

  it('is not stopped by scenery whose partner was deleted', async () => {
    const simulator = await payload.create({
      collection: 'simulators',
      data: { name: 'Example Sim', shortName: 'Example', slug: 'example-sim', order: 0 },
    })
    const category = await payload.create({
      collection: 'partner-categories',
      data: { name: 'Example category', blurb: 'Made-up blurb' },
    })
    const partner = await payload.create({
      collection: 'partners',
      data: { name: 'Example Scenery Shop', category: category.id } as never,
    })
    await airport({
      ...ZID,
      faa: 'XAA',
      scenery: [
        {
          simulators: [simulator.id],
          title: 'Example Field scenery',
          url: 'https://example.com/scenery',
          type: 'freeware',
          by: 'partner',
          partner: partner.id,
        },
      ],
    })
    await payload.delete({ collection: 'partners', id: partner.id })

    expect((await upload([['XAA', '', 'A', 'PU']])).switchedOn).toBe(1)

    expect(await facilities()).toEqual({ XAA: ['airport', true] })
    expect(await shown()).toEqual(['XAA'])
    expect(await switchedOnAt()).toEqual(expect.any(String))
  })

  it('happens once: a later upload shows nothing more and lists those that now qualify', async () => {
    const off = await airport({ ...ZID, faa: 'XAA' })
    await airport({ ...ZID, faa: 'XBB', icao: 'KXBB' })
    await airport({ ...ZID, faa: 'XCC' })
    await upload([
      ['XAA', '', 'A', 'PU'],
      ['XBB', '', 'A', 'PR'],
      ['XCC', '', 'A', 'PU'],
    ])
    const first = await switchedOnAt()
    await payload.update({ collection: 'airports', id: off.id, data: { showToPilots: false } })

    // XBB opens to the public; XAA is off by an editor's choice.
    const file: Facility[] = [
      ['XBB', '', 'A', 'PU'],
      ['XAA', '', 'A', 'PU'],
      ['XCC', '', 'A', 'PU'],
    ]
    const report: NasrAirportsReport = { updated: 1, switchedOn: null, notShown: ['KXBB', 'XAA'] }
    expect(airportLines(report)).toEqual([
      'Airports: 1 kinds and uses updated',
      'Public-use airports in ZID not shown to pilots: KXBB, XAA.',
    ])

    expect(await check(file)).toEqual(report)
    expect((await facilities()).KXBB).toEqual(['airport', false])

    expect(await upload(file)).toEqual(report)
    expect((await facilities()).KXBB).toEqual(['airport', true])
    expect(await shown()).toEqual(['XCC'])
    expect(await switchedOnAt()).toBe(first)
  })

  it('is checked against the airports sent with the bundle, as an upload will find them', async () => {
    stubList(listOf([]))
    const xml = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'airport-first.xml'),
      'utf8',
    )
    // The file puts KDAY under ZOB, and brings I69 (FAA identifier) and KIND (ICAO alone) in ZID.
    await airport({ ...ZID, icao: 'KDAY', faa: 'DAY' })
    await airport({ artcc: 'ZOB', icao: 'KCMH', faa: 'CMH' })
    const file: Facility[] = [
      ['DAY', 'KDAY', 'A', 'PU'],
      ['CMH', 'KCMH', 'A', 'PU'],
      ['I69', '', 'A', 'PU'],
      ['IND', 'KIND', 'A', 'PU'],
    ]
    const report: NasrAirportsReport = { updated: 4, switchedOn: 2, notShown: [] }

    expect(await check(file, { 'Airport.xml': xml })).toEqual(report)
    expect(await airports()).toHaveLength(2)
    expect(await upload(file, { 'Airport.xml': xml })).toEqual(report)
    expect(await shown()).toEqual(['I69', 'KCMH'])
  })
})
