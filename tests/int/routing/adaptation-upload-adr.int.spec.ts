import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import {
  NOT_ALLOWED_MESSAGE,
  type AdaptationReport,
  type RecordReport,
} from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { listOf, stubList } from './ourairports'

/** `ADR.xml` through the adaptation upload's two endpoints, with made-up files. */

let payload: Payload
let editor: User
/** The fixtures' texts, by file name. */
const texts: Record<string, string> = {}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
  for (const name of [
    'accriteria-carriers.xml',
    'accriteria-first.xml',
    'adar-first.xml',
    'adr-first.xml',
    'adr-second.xml',
    'airport-first.xml',
    'ierrcriteria.xml',
    'not-accriteria.xml',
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
  // Nor about the fixes the ADRs name: with each one stored, no report notes one that isn't.
  for (const fixId of ['ZZOOO', 'ZZQQQ', 'ZZSSS', 'ZZTTT', 'ZZWWW', 'ZZXYZ', 'ZZYYY']) {
    await payload.create({ collection: 'fixes', data: { fixId, region: 'X1' } })
  }
})

/** The text of each file sent, under its key. */
type Sent = { airport?: string; accriteria?: string; ierr?: string; adar?: string; adr?: string }
const NAMES: Record<keyof Sent, string> = {
  airport: 'Airport.xml',
  accriteria: 'ACCriteria.xml',
  ierr: 'IERRCriteria.xml',
  adar: 'ADAR.xml',
  adr: 'ADR.xml',
}

const send = (url: string, sent: Sent, user: User) => {
  const formData = new FormData()
  for (const [key, text] of Object.entries(sent)) {
    const name = NAMES[key as keyof Sent]
    formData.append(name, new File([text], name, { type: 'text/xml' }))
  }
  return callEndpoint(payload, url, { method: 'post', token: null, user, formData })
}
const check = (sent: Sent, user = editor) => send('/routing/adaptation-upload/check', sent, user)
const upload = (sent: Sent, user = editor) => send('/routing/adaptation-upload', sent, user)

const filesOf = (answer: { body: unknown }) => (answer.body as AdaptationReport).files
const adrOf = (answer: { body: unknown }) => filesOf(answer).adr!

const records = (counts: Partial<RecordReport>): RecordReport => ({
  added: [],
  changed: [],
  unchanged: [],
  editedByHand: [],
  removed: [],
  skipped: 0,
  ...counts,
})

/** `text` with `from` replaced, failing where it isn't there to replace. */
function changed(text: string, from: string | RegExp, to: string) {
  const result = text.replace(from, to)
  if (result === text) throw new Error(`Nothing to replace: ${from}`)
  return result
}

async function adrs() {
  const { docs } = await payload.find({
    collection: 'adrs',
    sort: 'adrId',
    depth: 1,
    pagination: false,
  })
  return docs
}
const adrNamed = async (adrId: string) => (await adrs()).find((each) => each.adrId === adrId)!
const codesIn = async (collection: 'airports' | 'aircraft-classes') =>
  (await payload.find({ collection, sort: 'code', depth: 0, pagination: false })).docs.map(
    ({ code }) => code,
  )
const codesOf = (list: unknown) =>
  ((list ?? []) as { code?: string }[]).map((each) => each.code).sort()
const release = async () =>
  (await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })).adr ?? {}

/** The first file with the classes it needs. */
const first = () => ({ accriteria: texts['accriteria-first.xml'], adr: texts['adr-first.xml'] })

describe('uploading ADR.xml', () => {
  it('checks without writing, then writes every field and the release', async () => {
    const checked = await check(first())

    expect(checked.status).toBe(200)
    // No `notes`: nothing in the file asks for one. KDAY, which only a line names, isn't created.
    expect(adrOf(checked)).toEqual({
      release: { version: 't501a501', date: '2027-01-15' },
      records: records({ added: ['MADEUP1', 'MADEUP2'] }),
      airportsCreated: ['KCMH', 'I69', 'KIND'],
    })
    expect(await adrs()).toEqual([])
    expect(await codesIn('airports')).toEqual([])
    expect(await codesIn('aircraft-classes')).toEqual([])
    const before = await release()
    expect(before.uploadedAt ?? null).toBeNull()
    expect(before.releaseVersion ?? null).toBeNull()

    const uploaded = await upload(first())

    expect(uploaded.status).toBe(200)
    expect(adrOf(uploaded)).toEqual(adrOf(checked))
    expect(await codesIn('airports')).toEqual(['I69', 'KCMH', 'KIND'])

    const [full, silent, ...others] = await adrs()
    expect(others).toEqual([])
    expect(full).toMatchObject({
      adrId: 'MADEUP1',
      lowerAltitude: 11000,
      upperAltitude: 99900,
      order: 40,
      autoRouteLimit: 120,
      navRequirements: [{ criteria: 'rnav-departure', priority: 7 }],
      routeString: '.ZZPP4.ZZQQQ..ZZRRR..',
      silentRouteString: null,
      clearanceText: 'INVENTED TEXT',
      procedure: 'ZZPP4',
      protectedAreaOverwrite: 'Prohibit',
      contentCriteria: ['..ZZRRR..ZZUUU..', '..ZZVVV..'],
      faaComment: 'Invented comment for the first test ADR.',
      transitionFixes: [
        { fix: 'ZZQQQ', region: 'X1', kind: 'explicit', index: 3, procedure: null },
        { fix: 'ZZSSS', region: 'X1', kind: 'implicit', index: 2, procedure: 'ZZPP4' },
        { fix: 'ZZTTT', region: 'X2', kind: 'append', index: null, procedure: null },
      ],
      crossingLines: [
        {
          lineId: 'LINEONE',
          transitionFix: 'ZZQQQ',
          region: 'X1',
          distance: 65,
          lowerAltitude: 12000,
          upperAltitude: 23000,
          airports: ['KCMH', 'KDAY'],
          aircraftClasses: ['NATJ', 'XXONLYLINE'],
          applicability: 'direct-or-adapted',
          prefersLine: true,
          routeListKind: 'prohibited',
          routeList: [
            { type: 'AIRWAY', routeId: 'X901' },
            { type: 'DP', routeId: 'ZZPP4' },
          ],
          points: [
            { latitude: 12.512533, longitude: -45.2525 },
            { latitude: -7.108333, longitude: 101.344583 },
          ],
        },
        {
          lineId: 'LINETWO',
          transitionFix: 'ZZWWW',
          applicability: 'direct',
          prefersLine: false,
          routeListKind: null,
          routeList: [],
          points: [
            { latitude: 10, longitude: -20 },
            { latitude: 11, longitude: -20 },
            { latitude: 12, longitude: -21.5 },
          ],
        },
      ],
    })
    expect(codesOf(full.airports)).toEqual(['I69', 'KCMH'])
    expect(codesOf(full.aircraftClasses)).toEqual(['NATJ', 'NATK'])

    expect(silent).toMatchObject({
      adrId: 'MADEUP2',
      routeString: null,
      silentRouteString: '..ZZXYZ..',
      crossingLines: [],
    })
    // NATALL names no class.
    expect(silent.aircraftClasses ?? []).toEqual([])
    expect(codesOf(silent.airports)).toEqual(['KIND'])

    const after = await release()
    expect(after).toMatchObject({
      releaseVersion: 't501a501',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
    expect(after.uploadedAt).toEqual(expect.any(String))
  })

  it('adds, changes, keeps and removes on later uploads', async () => {
    await upload(first())
    const before = await adrNamed('MADEUP2')

    // MADEUP1 lists its airports and classes in another order, which is no change.
    const second = { adr: texts['adr-second.xml'] }
    const expected = {
      release: { version: 't502a502', date: '2027-02-12' },
      records: records({ added: ['MADEUP3'], changed: ['MADEUP2'], unchanged: ['MADEUP1'] }),
      airportsCreated: ['XY9', 'KORD'],
      notes: ["Record MADEUP3 is silent and carries clearance text, which ICT doesn't use yet."],
    }
    expect(adrOf(await check(second))).toEqual(expected)
    expect(await adrs()).toHaveLength(2)

    expect(adrOf(await upload(second))).toEqual(expected)
    const after = await adrNamed('MADEUP2')
    expect(after).toMatchObject({
      id: before.id,
      routeString: '..ZZXYZ..ZZYYY..',
      silentRouteString: null,
      transitionFixes: [{ fix: 'ZZYYY', index: 4 }],
      crossingLines: [{ lineId: 'LINETHREE', applicability: 'adapted' }],
    })
    expect(after.transitionFixes).toHaveLength(1)
    expect((await release()).releaseVersion).toBe('t502a502')

    // The first file again: MADEUP3 is gone from it, and MADEUP2 is as it was.
    const back = await upload({ adr: texts['adr-first.xml'] })
    expect(adrOf(back)).toMatchObject({
      records: records({ changed: ['MADEUP2'], unchanged: ['MADEUP1'], removed: ['MADEUP3'] }),
      airportsCreated: [],
    })
    expect((await adrs()).map(({ adrId }) => adrId)).toEqual(['MADEUP1', 'MADEUP2'])
    expect(await adrNamed('MADEUP2')).toMatchObject({
      routeString: null,
      silentRouteString: '..ZZXYZ..',
      crossingLines: [],
    })
    // No airport goes with it.
    expect(await codesIn('airports')).toEqual(['I69', 'KCMH', 'KIND', 'KORD', 'XY9'])
  })

  it('sees a change deep in a crossing line', async () => {
    await upload(first())
    const moved = changed(texts['adr-first.xml'], '07063000S', '07063000N')

    expect(adrOf(await upload({ adr: moved })).records).toEqual(
      records({ changed: ['MADEUP1'], unchanged: ['MADEUP2'] }),
    )
    expect((await adrNamed('MADEUP1')).crossingLines![0].points![1].latitude).toBe(7.108333)
  })

  it('goes in one upload with the other four files, and leaves the ADAR routes alone', async () => {
    const files = {
      ...first(),
      airport: texts['airport-first.xml'],
      ierr: texts['ierrcriteria.xml'],
      adar: texts['adar-first.xml'],
    }
    for (const act of [check, upload]) {
      const answer = await act(files)
      expect(answer.status).toBe(200)
      expect(Object.keys(filesOf(answer))).toEqual([
        'airport',
        'accriteria',
        'ierrcriteria',
        'adar',
        'adr',
      ])
      expect(filesOf(answer).adar!.records.added).toEqual(['TSTA', 'TSTB', 'TSTC'])
      expect(adrOf(answer).records.added).toEqual(['MADEUP1', 'MADEUP2'])
      expect(adrOf(answer).airportsCreated).toEqual([])
    }

    const routes = async () =>
      (await payload.find({ collection: 'adars', sort: 'adarId', depth: 0 })).docs
    const before = await routes()
    expect(before).toHaveLength(3)
    await upload({ adr: texts['adr-second.xml'] })
    expect(await routes()).toEqual(before)
  })

  it('is for a routing editor only', async () => {
    const other = await payload.create({
      collection: 'users',
      data: { email: 'nobody@example.com', password: 'example-password' },
    })
    for (const act of [check, upload]) {
      const refused = await act(first(), other)
      expect(refused.status).toBe(403)
      expect(refused.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
    }
    expect(await adrs()).toEqual([])
  })
})

describe('the airports ADR.xml names', () => {
  it('creates one the CMS lacks with one identifier', async () => {
    await upload(first())

    const { docs } = await payload.find({ collection: 'airports', depth: 0 })
    const byCode = Object.fromEntries(docs.map((each) => [each.code, each]))
    expect(byCode.KCMH).toMatchObject({ icao: 'KCMH', faa: null, name: null })
    expect(byCode.I69).toMatchObject({ icao: null, faa: 'I69', editedSinceUpload: false })
  })

  it('finds its airport among those an Airport.xml sent with it adds, and creates none', async () => {
    const sent = {
      ...first(),
      airport: texts['airport-first.xml'],
      adr: changed(texts['adr-first.xml'], '<AirportID>KIND<', '<AirportID>KORD<'),
    }

    for (const act of [check, upload]) {
      const answer = await act(sent)
      expect(adrOf(answer).airportsCreated).toEqual([])
      // Every airport of the file, the ADR's KORD among them.
      expect(filesOf(answer).airport!.records).toMatchObject({ added: 6, skipped: 0 })
    }
    expect(await codesIn('airports')).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD', 'S12'])
    expect(codesOf((await adrNamed('MADEUP2')).airports)).toEqual(['KORD'])
  })

  it('creates and reports once an airport that ADAR.xml lacks too', async () => {
    const sent = { ...first(), adar: texts['adar-first.xml'] }

    for (const act of [check, upload]) {
      const files = filesOf(await act(sent))
      expect([...files.adar!.airportsCreated!].sort()).toEqual([
        'I69',
        'KCMH',
        'KDAY',
        'KIND',
        'KORD',
      ])
      expect(files.adr!.airportsCreated).toEqual([])
    }
    expect(await codesIn('airports')).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD'])
  })
})

describe('the aircraft classes ADR.xml names', () => {
  it('keeps another facility’s class that a record names, from an ACCriteria.xml sent with it', async () => {
    const answer = await upload({
      accriteria: texts['accriteria-carriers.xml'],
      adr: changed(texts['adr-first.xml'], '>NATK<', '>XXLINES<'),
    })

    expect(answer.status).toBe(200)
    expect(await codesIn('aircraft-classes')).toEqual(['NATJ', 'XXLINES'])
    expect(codesOf((await adrNamed('MADEUP1')).aircraftClasses)).toEqual(['NATJ', 'XXLINES'])
  })
})

describe('refusals of ADR.xml', () => {
  async function refused(sent: Sent, messages: string[]) {
    for (const act of [check, upload]) {
      const answer = await act(sent)
      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ errors: messages.map((message) => ({ message })) })
    }
    expect(await adrs()).toEqual([])
    expect(await codesIn('airports')).toEqual([])
    expect(await codesIn('aircraft-classes')).toEqual([])
    expect((await release()).uploadedAt ?? null).toBeNull()
  }

  it('refuses another file, naming its root element', async () => {
    await refused({ adr: texts['not-accriteria.xml'] }, [
      "That isn't an ADR file: its root element is <Airport_Records>.",
    ])
  })

  it('refuses a file with no records, so it can’t remove every ADR', async () => {
    await refused({ adr: '<ADR_Records/>' }, [
      'That ADR.xml has no routes in it. Nothing was changed.',
    ])
  })

  it('refuses a class the CMS lacks, sent without ACCriteria.xml', async () => {
    await refused({ adr: texts['adr-first.xml'] }, [
      "Record MADEUP1 names aircraft class NATJ, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADR.xml.",
      "Record MADEUP1 names aircraft class NATK, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADR.xml.",
    ])
  })

  it('refuses a class the ACCriteria.xml sent with it doesn’t define, or that isn’t one list', async () => {
    const accriteria = texts['accriteria-carriers.xml']
    await refused({ accriteria, adr: texts['adr-first.xml'] }, [
      "Record MADEUP1 names aircraft class NATK, which the CMS doesn't have and that ACCriteria.xml doesn't define.",
    ])
    const mixed = changed(texts['adr-first.xml'], '>NATK<', '>XXMIXED<')
    await refused({ accriteria, adr: mixed }, [
      "Record MADEUP1 names aircraft class XXMIXED, which isn't a list of aircraft types or a list of carriers. Classes like that aren't supported yet.",
    ])
  })

  it('lists every fault together in file order, and writes none of the files sent with it', async () => {
    const adr = changed(
      changed(texts['adr-first.xml'], '>NATK<', '>NATZ<'),
      /<ADRAirportList>\s*<AirportID>KIND<\/AirportID>\s*<\/ADRAirportList>/,
      '',
    )
    const sent = {
      airport: texts['airport-first.xml'],
      accriteria: texts['accriteria-first.xml'],
      adar: texts['adar-first.xml'],
      adr,
    }

    await refused(sent, [
      "Record MADEUP1 names aircraft class NATZ, which the CMS doesn't have and that ACCriteria.xml doesn't define.",
      'Record MADEUP2 names no airport.',
    ])
    expect((await payload.count({ collection: 'adars' })).totalDocs).toBe(0)
  })
})
