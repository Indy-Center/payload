import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import {
  NOT_ALLOWED_MESSAGE,
  type AdaptationReport,
  type RecordReport,
} from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/**
 * `DP.xml`, `Airway.xml` and `Fix.xml` through the adaptation upload's two endpoints, with made-up
 * files.
 */

let payload: Payload
let editor: User
/** The fixtures' texts, by file name. */
const texts: Record<string, string> = {}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
  for (const name of [
    'accriteria-first.xml',
    'adr-first.xml',
    'airway-first.xml',
    'dp-first.xml',
    'fix-first.xml',
    'not-accriteria.xml',
  ]) {
    texts[name] = await readFile(path.join(fixtures, name), 'utf8')
  }
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['routing:editor'] },
  })
})

/** The text of each file sent, under its key. */
type Sent = { accriteria?: string; adr?: string; dp?: string; airway?: string; fix?: string }
const NAMES: Record<keyof Sent, string> = {
  accriteria: 'ACCriteria.xml',
  adr: 'ADR.xml',
  dp: 'DP.xml',
  airway: 'Airway.xml',
  fix: 'Fix.xml',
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

const records = (counts: Partial<RecordReport>): RecordReport => ({
  added: 0,
  changed: [],
  unchanged: 0,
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

const procedures = async () =>
  (
    await payload.find({
      collection: 'departure-procedures',
      sort: 'procedureId',
      depth: 0,
      pagination: false,
    })
  ).docs
const airways = async () =>
  (await payload.find({ collection: 'airways', sort: 'airwayId', depth: 0, pagination: false }))
    .docs
const fixes = async () =>
  (
    await payload.find({
      collection: 'fixes',
      sort: ['fixId', 'region'],
      depth: 0,
      pagination: false,
    })
  ).docs
/** The stored fixes as "name region". */
const fixNames = async () => (await fixes()).map(({ fixId, region }) => `${fixId} ${region}`)
const release = async (key: 'dp' | 'airway' | 'fix') =>
  (await payload.findGlobal({ slug: 'adaptation-data', depth: 0 }))[key] ?? {}

const storeFix = (fixId: string, region: string) =>
  payload.create({ collection: 'fixes', data: { fixId, region }, overrideAccess: true })
/** Every fix the ADRs of `adr-first.xml` name, the last by a crossing line only. */
const ADR_FIXES = ['ZZQQQ', 'ZZSSS', 'ZZTTT', 'ZZXYZ', 'ZZWWW']
/** Every fix ZID's procedures of `dp-first.xml` name. */
const DP_FIXES = ['WXFFA', 'WXFFB', 'WXFFC', 'WXFFD', 'WXFFE']
async function storeFixes(names: string[]) {
  for (const name of names) await storeFix(name, 'X1')
}

/** `adr-first.xml` with the classes it needs. */
const adrFiles = () => ({
  accriteria: texts['accriteria-first.xml'],
  adr: texts['adr-first.xml'],
})

/** Checks and uploads `sent`, expecting this refusal each time and nothing written. */
async function refused(sent: Sent, messages: string[]) {
  for (const act of [check, upload]) {
    const answer = await act(sent)
    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({ errors: messages.map((message) => ({ message })) })
  }
  expect(await procedures()).toEqual([])
  expect(await airways()).toEqual([])
  for (const key of ['dp', 'airway', 'fix'] as const) {
    expect((await release(key)).uploadedAt ?? null).toBeNull()
  }
}

describe('uploading DP.xml', () => {
  beforeEach(() => storeFixes(DP_FIXES))

  it('checks without writing, then writes ZID’s procedures and the release', async () => {
    const sent = { dp: texts['dp-first.xml'] }
    const checked = await check(sent)

    expect(checked.status).toBe(200)
    // Skipped: another centre's, and one that names no centre.
    expect(filesOf(checked)).toEqual({
      dp: {
        release: { version: 't601a601', date: '2027-01-15' },
        records: records({ added: 2, skipped: 2 }),
      },
    })
    expect(await procedures()).toEqual([])
    const before = await release('dp')
    expect(before.uploadedAt ?? null).toBeNull()
    expect(before.releaseVersion ?? null).toBeNull()

    expect(filesOf(await upload(sent))).toEqual(filesOf(checked))

    const [full, plain, ...others] = await procedures()
    expect(others).toEqual([])
    expect(full).toMatchObject({
      procedureId: 'WXDEP1',
      navCriteria: ['RNAV-DEPARTURE', 'TST-DEPART'],
      commonRoute: [
        { fixId: 'WXFFB', region: 'X1' },
        { fixId: 'WXFFA', region: 'X1' },
      ],
      airports: [
        {
          airport: 'KCMH',
          runwayTransitions: [
            {
              transitionId: 'RW99',
              fixes: [
                { fixId: 'WXFFE', region: 'X2' },
                { fixId: 'WXFFB', region: 'X1' },
              ],
            },
            { transitionId: 'RW98', fixes: [{ fixId: 'WXFFB', region: 'X1' }] },
          ],
        },
        { airport: 'I69', runwayTransitions: [] },
      ],
      transitions: [
        {
          transitionId: 'WXFFD',
          fixes: [
            { fixId: 'WXFFD', region: 'X1' },
            { fixId: 'WXFFA', region: 'X1' },
          ],
        },
        { transitionId: 'WXFFC', fixes: [{ fixId: 'WXFFC', region: 'X2' }] },
      ],
    })
    expect(plain).toMatchObject({
      procedureId: 'WXDEP2',
      commonRoute: [{ fixId: 'WXFFA', region: 'X1' }],
      airports: [{ airport: 'KIND', runwayTransitions: [] }],
      transitions: [],
    })
    expect(plain.navCriteria ?? []).toEqual([])
    // A procedure creates no airport.
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(0)

    const after = await release('dp')
    expect(after).toMatchObject({
      releaseVersion: 't601a601',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
    expect(after.uploadedAt).toEqual(expect.any(String))
  })

  it('writes no row for a file that changes nothing', async () => {
    await upload({ dp: texts['dp-first.xml'] })
    const before = await procedures()

    expect(filesOf(await upload({ dp: texts['dp-first.xml'] })).dp!.records).toEqual(
      records({ unchanged: 2, skipped: 2 }),
    )
    expect(await procedures()).toEqual(before)
  })

  it('adds, changes and removes on a later upload, a check first', async () => {
    await upload({ dp: texts['dp-first.xml'] })
    const [before] = await procedures()
    // WXDEP1 changes deep in a runway transition, WXDEP2 leaves ZID, and WXDEP8 joins it.
    let dp = changed(texts['dp-first.xml'], '<FixID>WXFFE</FixID>', '<FixID>WXFFG</FixID>')
    dp = changed(dp, /(WXDEP2<\/RouteId>\s*<ControllingARTCCId>)ZID/, '$1ZXX')
    dp = changed(dp, /(WXDEP8<\/RouteId>\s*<ControllingARTCCId>)ZXX/, '$1ZID')
    const expected = records({ added: 1, changed: ['WXDEP1'], removed: ['WXDEP2'], skipped: 2 })

    expect(filesOf(await check({ dp })).dp!.records).toEqual(expected)
    expect((await procedures())[0]).toEqual(before)

    expect(filesOf(await upload({ dp })).dp!.records).toEqual(expected)
    const after = await procedures()
    expect(after.map(({ procedureId }) => procedureId)).toEqual(['WXDEP1', 'WXDEP8'])
    expect(after[0].id).toBe(before.id)
    expect(after[0].airports![0].runwayTransitions![0].fixes).toMatchObject([
      { fixId: 'WXFFG', region: 'X2' },
      { fixId: 'WXFFB', region: 'X1' },
    ])
  })

  it('refuses another file, naming its root element', async () => {
    await refused({ dp: texts['not-accriteria.xml'] }, [
      "That isn't a DP file: its root element is <Airport_Records>.",
    ])
  })

  it('refuses a file with no procedure of ZID’s', async () => {
    const message = 'That DP.xml has nothing for ZID in it. Nothing was changed.'
    await refused({ dp: '<DP_Records/>' }, [message])
    await refused({ dp: texts['dp-first.xml'].replaceAll('>ZID<', '>ZXX<') }, [message])
  })
})

describe('uploading Airway.xml', () => {
  /** WX901 has both of these; WX902 only the second; WX903 only a namesake of the first. */
  beforeEach(async () => {
    await storeFix('WXFFA', 'X1')
    await storeFix('WXFFB', 'X1')
  })

  it('checks without writing, then writes each airway with a stored fix, whole', async () => {
    const sent = { airway: texts['airway-first.xml'] }
    const checked = await check(sent)

    expect(checked.status).toBe(200)
    expect(filesOf(checked)).toEqual({
      airway: {
        release: { version: 't701a701', date: '2027-01-15' },
        records: records({ added: 2, skipped: 1 }),
      },
    })
    expect(await airways()).toEqual([])
    const before = await release('airway')
    expect(before.uploadedAt ?? null).toBeNull()
    expect(before.releaseVersion ?? null).toBeNull()

    expect(filesOf(await upload(sent))).toEqual(filesOf(checked))

    const stored = await airways()
    expect(stored).toHaveLength(2)
    expect(stored).toMatchObject([
      {
        airwayId: 'WX901',
        lowerAltitude: 1200,
        upperAltitude: 17900,
        fixes: [
          { fixId: 'WXFFC', region: 'X2' },
          { fixId: 'WXFFA', region: 'X1' },
          { fixId: 'WXFFB', region: 'X1' },
        ],
      },
      {
        airwayId: 'WX902',
        lowerAltitude: null,
        upperAltitude: null,
        fixes: [
          { fixId: 'WXFFB', region: 'X1' },
          { fixId: 'WXFFE', region: 'X2' },
        ],
      },
    ])
    expect(await release('airway')).toMatchObject({
      releaseVersion: 't701a701',
      releaseDate: '2027-01-15',
      uploadedAt: expect.any(String),
      uploadedBy: editor.id,
    })
  })

  it('writes no row for a file that changes nothing', async () => {
    await upload({ airway: texts['airway-first.xml'] })
    const before = await airways()

    expect(filesOf(await upload({ airway: texts['airway-first.xml'] })).airway!.records).toEqual(
      records({ unchanged: 2, skipped: 1 }),
    )
    expect(await airways()).toEqual(before)
  })

  it('changes one, and removes one that no longer has a stored fix', async () => {
    await upload({ airway: texts['airway-first.xml'] })
    const [before] = await airways()
    await payload.delete({ collection: 'fixes', where: { fixId: { equals: 'WXFFB' } } })
    const airway = changed(texts['airway-first.xml'], '17900', '17000')
    const expected = records({ changed: ['WX901'], removed: ['WX902'], skipped: 2 })

    expect(filesOf(await check({ airway })).airway!.records).toEqual(expected)
    expect((await airways())[0]).toEqual(before)

    expect(filesOf(await upload({ airway })).airway!.records).toEqual(expected)
    const after = await airways()
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: before.id, airwayId: 'WX901', upperAltitude: 17000 })
  })

  it('removes one the file no longer has', async () => {
    await upload({ airway: texts['airway-first.xml'] })
    const airway = changed(texts['airway-first.xml'], '>WX902<', '>WX904<')

    expect(filesOf(await upload({ airway })).airway!.records).toEqual(
      records({ added: 1, unchanged: 1, removed: ['WX902'], skipped: 1 }),
    )
    expect((await airways()).map(({ airwayId }) => airwayId)).toEqual(['WX901', 'WX904'])
  })

  it('refuses another file, naming its root element', async () => {
    await refused({ airway: texts['not-accriteria.xml'] }, [
      "That isn't an Airway file: its root element is <Airport_Records>.",
    ])
  })

  it('refuses a file with no airway to keep, and writes none of the files sent with it', async () => {
    const airway = texts['airway-first.xml'].replaceAll('>X1<', '>X9<')
    await refused({ dp: texts['dp-first.xml'], airway }, [
      'That Airway.xml has nothing for ZID in it. Nothing was changed.',
    ])
  })
})

describe('Airway.xml with no fixes stored', () => {
  it('is refused, saying to upload the fixes', async () => {
    await refused({ airway: texts['airway-first.xml'] }, [
      'Upload Fix.xml before or with Airway.xml: which airways to keep depends on the fixes.',
    ])
  })
})

describe('uploading Fix.xml', () => {
  const inArea = ['WXFFA X1', 'WXFFB X1', 'WXFFH X1', 'WXFFH X2']

  it('checks without writing, then writes the fixes in the area and the release', async () => {
    const sent = { fix: texts['fix-first.xml'] }
    const checked = await check(sent)

    expect(checked.status).toBe(200)
    // The excluded record is not one of the file's fixes, so it isn't counted.
    expect(filesOf(checked)).toEqual({
      fix: {
        release: { version: 't801a801', date: '2027-01-15' },
        records: records({ added: 4, changed: 0, removed: 0, skipped: 8 }),
      },
    })
    expect(await fixes()).toEqual([])
    const before = await release('fix')
    expect(before.uploadedAt ?? null).toBeNull()
    expect(before.releaseVersion ?? null).toBeNull()

    expect(filesOf(await upload(sent))).toEqual(filesOf(checked))

    expect(await fixNames()).toEqual(inArea)
    expect((await fixes()).slice(0, 2)).toMatchObject([
      {
        fixId: 'WXFFA',
        region: 'X1',
        kind: 'WAYPOINT',
        name: 'WXFFA',
        // 12 degrees, 34 minutes, 56.78 seconds, north and west.
        latitude: 12.582439,
        longitude: -12.582439,
        inArea: true,
      },
      { fixId: 'WXFFB', kind: 'VOR', name: 'MADEUP HILL', latitude: 13, longitude: -13.5 },
    ])
    expect(await release('fix')).toMatchObject({
      releaseVersion: 't801a801',
      releaseDate: '2027-01-15',
      uploadedAt: expect.any(String),
      uploadedBy: editor.id,
    })
  })

  it('keeps one outside the area that a stored ADR names, as a transition fix or a line’s', async () => {
    await upload(adrFiles())
    await upload({ fix: texts['fix-first.xml'] })

    // ADR MADEUP1 has ZZTTT as a transition fix, and ZZWWW only on a crossing line.
    expect(await fixNames()).toEqual([...inArea, 'ZZTTT X2', 'ZZWWW X2'])
    expect((await fixes()).at(-1)).toMatchObject({ latitude: 5, longitude: -5, inArea: false })
  })

  it('keeps one outside the area that an ADR names by its name where its id differs', async () => {
    await upload(adrFiles())
    // The file gives ZZWWW another id; an ADR's crossing line still names it ZZWWW.
    await upload({ fix: changed(texts['fix-first.xml'], '<FixId>ZZWWW<', '<FixId>ZZW01<') })

    expect(await fixNames()).toEqual([...inArea, 'ZZTTT X2', 'ZZW01 X2'])
    expect((await fixes()).at(-1)).toMatchObject({ fixId: 'ZZW01', name: 'ZZWWW', inArea: false })
  })

  it('keeps one outside the area that a procedure names, sent with it or stored', async () => {
    const named = ['WXFFC X2', 'WXFFC X3', 'WXFFD X1', 'WXFFE X2']
    // WXFFC has two namesakes outside the area, both kept; WXFFA has one inside it, so the one
    // outside is not.
    const kept = [...inArea, ...named].sort()
    const sent = { dp: texts['dp-first.xml'], fix: texts['fix-first.xml'] }
    const expected = records({ added: 8, changed: 0, removed: 0, skipped: 4 })

    expect(filesOf(await check(sent)).fix!.records).toEqual(expected)
    expect(filesOf(await upload(sent)).fix!.records).toEqual(expected)
    expect(await fixNames()).toEqual(kept)
    // South and east.
    expect((await fixes()).find(({ fixId }) => fixId === 'WXFFC')).toMatchObject({
      region: 'X2',
      latitude: -7.108333,
      longitude: 101.344583,
    })

    await upload({ fix: texts['fix-first.xml'] })
    expect(await fixNames()).toEqual(kept)
  })

  it('judges by the ADRs and procedures sent with it, not those they replace', async () => {
    await upload({ ...adrFiles(), dp: texts['dp-first.xml'], fix: texts['fix-first.xml'] })
    expect(await fixNames()).toHaveLength(10)
    const adr = texts['adr-first.xml'].replaceAll('ZZTTT', 'ZZQQQ').replaceAll('ZZWWW', 'ZZQQQ')
    const dp = texts['dp-first.xml'].replaceAll('>WXFFC<', '>WXFFB<')

    const sent = { adr, dp, fix: texts['fix-first.xml'] }
    const expected = records({ unchanged: 6, changed: 0, removed: 4, skipped: 6 })
    expect(filesOf(await check(sent)).fix!.records).toEqual(expected)
    expect(filesOf(await upload(sent)).fix!.records).toEqual(expected)
    expect(await fixNames()).toEqual([...inArea, 'WXFFD X1', 'WXFFE X2'].sort())
  })

  it('writes no row for a file that changes nothing', async () => {
    await upload({ fix: texts['fix-first.xml'] })
    const before = await fixes()

    expect(filesOf(await upload({ fix: texts['fix-first.xml'] })).fix!.records).toEqual(
      records({ unchanged: 4, changed: 0, removed: 0, skipped: 8 }),
    )
    expect(await fixes()).toEqual(before)
  })

  it('adds, changes and removes on a later upload, as counts, a check first', async () => {
    await upload({ fix: texts['fix-first.xml'] })
    const before = await fixes()
    // WXFFB moves, WXFFA leaves the area, and WXFFH of X2 becomes one of another region.
    let fix = changed(texts['fix-first.xml'], '013300000W', '013000000W')
    fix = changed(fix, '<InAOI>true</InAOI>', '<InAOI>false</InAOI>')
    fix = changed(fix, /(WXFFH<\/FixId>\s*<IcaoCode>)X2/, '$1X3')
    const expected = records({ added: 1, changed: 1, unchanged: 1, removed: 2, skipped: 9 })

    expect(filesOf(await check({ fix })).fix!.records).toEqual(expected)
    expect(await fixes()).toEqual(before)

    expect(filesOf(await upload({ fix })).fix!.records).toEqual(expected)
    expect(await fixNames()).toEqual(['WXFFB X1', 'WXFFH X1', 'WXFFH X3'])
    expect((await fixes())[0]).toMatchObject({ id: before[1].id, longitude: -13 })
  })

  it('refuses another file, naming its root element', async () => {
    await refused({ fix: texts['not-accriteria.xml'] }, [
      "That isn't a Fix file: its root element is <Airport_Records>.",
    ])
  })

  it('refuses a file with no fix to keep, and writes none of the files sent with it', async () => {
    const message = 'That Fix.xml has nothing for ZID in it. Nothing was changed.'
    await refused({ fix: '<Fix_Records/>', airway: texts['airway-first.xml'] }, [message])
    await refused({ fix: texts['fix-first.xml'].replaceAll('>true<', '>false<') }, [message])
    expect(await fixes()).toEqual([])
  })

  it('refuses a kept fix whose position can’t be read, naming each', async () => {
    // WXFFZ's can't be read either, but it isn't kept.
    let fix = changed(texts['fix-first.xml'], '12345678N', '1234N')
    fix = changed(fix, '<Longitude>014000000W</Longitude>', '')
    await refused({ dp: texts['dp-first.xml'], fix }, [
      "Fix WXFFA has a position the CMS can't read.",
      "Fix WXFFH has a position the CMS can't read.",
    ])
    expect(await fixes()).toEqual([])
  })
})

describe('DP.xml, Airway.xml and Fix.xml sent together', () => {
  const all = () => ({
    dp: texts['dp-first.xml'],
    airway: texts['airway-first.xml'],
    fix: texts['fix-first.xml'],
  })

  it('keeps the airways of the fixes it keeps, which the procedures decide', async () => {
    for (const act of [check, upload]) {
      const files = filesOf(await act(all()))
      expect(Object.keys(files)).toEqual(['dp', 'airway', 'fix'])
      expect(files.dp!.records).toEqual(records({ added: 2, skipped: 2 }))
      // WX903 is kept only for WXFFD, which is kept only because procedure WXDEP1 names it.
      expect(files.airway!.records).toEqual(records({ added: 3 }))
      expect(files.fix!.records).toEqual(records({ added: 8, changed: 0, removed: 0, skipped: 4 }))
      for (const file of Object.values(files)) expect(file).not.toHaveProperty('notes')
    }
    expect((await airways()).map(({ airwayId }) => airwayId)).toEqual(['WX901', 'WX902', 'WX903'])
  })

  it('judges airways by the fixes sent, not those stored', async () => {
    await storeFix('WXFFD', 'X1')
    await upload({ airway: texts['airway-first.xml'], fix: texts['fix-first.xml'] })

    expect((await airways()).map(({ airwayId }) => airwayId)).toEqual(['WX901', 'WX902'])
  })

  it('leaves stored airways as they are when the fixes change without Airway.xml', async () => {
    await upload(all())
    const before = await airways()
    // WXFFB leaves the area and no procedure names it: WX902 is left with WXFFE, now unnamed too.
    const dp = texts['dp-first.xml'].replaceAll('>WXFFB<', '>WXFFA<').replaceAll('WXFFE', 'WXFFA')
    const fix = changed(texts['fix-first.xml'], /(MADEUP HILL<\/FixName>\s*<InAOI>)true/, '$1false')
    await upload({ dp, fix })

    expect(await fixNames()).not.toContain('WXFFB X1')
    expect(await airways()).toEqual(before)

    expect(filesOf(await upload({ airway: texts['airway-first.xml'] })).airway!.records).toEqual(
      records({ unchanged: 2, removed: ['WX902'], skipped: 1 }),
    )
  })
})

describe('the note of fixes named and not stored', () => {
  const note = (names: string[]) =>
    `${names.length} fixes named here are not stored: ${names.join(', ')}. Upload Fix.xml again to add them.`

  it('is on DP.xml for the fixes its procedures name, by name whatever the region', async () => {
    await storeFix('WXFFB', 'X9')

    for (const act of [check, upload]) {
      const { dp } = filesOf(await act({ dp: texts['dp-first.xml'] }))
      expect(dp!.notes).toEqual([note(['WXFFA', 'WXFFC', 'WXFFD', 'WXFFE'])])
    }
  })

  it('is on ADR.xml for its transition fixes and its lines’', async () => {
    await storeFix('ZZQQQ', 'X1')

    for (const act of [check, upload]) {
      const { adr } = filesOf(await act(adrFiles()))
      expect(adr!.notes).toEqual([note(['ZZSSS', 'ZZTTT', 'ZZWWW', 'ZZXYZ'])])
    }
  })

  it('is on each file for its own fixes when both are sent', async () => {
    await storeFixes(
      [...ADR_FIXES, ...DP_FIXES].filter((name) => !/ZZWWW|ZZSSS|WXFF[DE]/.test(name)),
    )

    const files = filesOf(await upload({ ...adrFiles(), dp: texts['dp-first.xml'] }))
    expect(files.adr!.notes).toEqual([note(['ZZSSS', 'ZZWWW'])])
    expect(files.dp!.notes).toEqual([note(['WXFFD', 'WXFFE'])])
  })

  it('takes a fix stored under another id as stored where its name is the one named', async () => {
    await storeFixes(ADR_FIXES.filter((name) => !/ZZSSS|ZZWWW/.test(name)))
    await payload.create({
      collection: 'fixes',
      data: { fixId: 'ZZS01', region: 'X1', name: 'ZZSSS' },
      overrideAccess: true,
    })

    for (const act of [check, upload]) {
      const { adr } = filesOf(await act(adrFiles()))
      expect(adr!.notes).toEqual([
        '1 fix named here is not stored: ZZWWW. Upload Fix.xml again to add it.',
      ])
    }
  })

  it('is absent where Fix.xml is sent too, even for a fix it lacks', async () => {
    // fix-first.xml has no ZZQQQ, which an ADR names, and here no WXFFE, which a procedure does.
    const fix = texts['fix-first.xml'].replaceAll('WXFFE', 'WXFFG')
    const sent = { ...adrFiles(), dp: texts['dp-first.xml'], fix }

    for (const act of [check, upload]) {
      const files = filesOf(await act(sent))
      expect(files.adr).not.toHaveProperty('notes')
      expect(files.dp).not.toHaveProperty('notes')
    }
    const names = await fixNames()
    expect(names.filter((name) => /ZZQQQ|WXFFE/.test(name))).toEqual([])
  })

  it('is absent where every one is stored', async () => {
    await storeFixes([...ADR_FIXES, ...DP_FIXES])

    const files = filesOf(await upload({ ...adrFiles(), dp: texts['dp-first.xml'] }))
    expect(files.adr).not.toHaveProperty('notes')
    expect(files.dp).not.toHaveProperty('notes')
  })
})

describe('the RNAV cross-check of ADRs and procedures', () => {
  beforeEach(() => storeFixes([...ADR_FIXES, ...DP_FIXES]))

  /** MADEUP1 has RNAV-DEPARTURE and leaves by this procedure, which has it too. */
  const dp = () => texts['dp-first.xml'].replaceAll('>WXDEP1<', '>ZZPP4<')
  const conventional = () => changed(dp(), '>RNAV-DEPARTURE<', '>TST-OTHER<')
  const conventionalAdr = () => ({
    ...adrFiles(),
    adr: changed(texts['adr-first.xml'], /<ADRIERRCriteria>[\s\S]*?<\/ADRIERRCriteria>/, ''),
  })
  const adrHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the ADR has it.'
  const procedureHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the procedure has it.'

  it('says nothing where they agree, or the ADR’s procedure isn’t stored', async () => {
    expect(filesOf(await upload(adrFiles())).adr).not.toHaveProperty('notes')
    expect(filesOf(await upload({ dp: texts['dp-first.xml'] })).dp).not.toHaveProperty('notes')
    const both = filesOf(await upload({ ...adrFiles(), dp: dp() }))
    expect(both.adr).not.toHaveProperty('notes')
    expect(both.dp).not.toHaveProperty('notes')
  })

  it('notes on DP.xml a stored ADR that disagrees, and refuses nothing', async () => {
    await upload(adrFiles())

    for (const act of [check, upload]) {
      const { dp: report } = filesOf(await act({ dp: conventional() }))
      expect(report!.notes).toEqual([adrHasIt])
    }
    expect(await procedures()).toHaveLength(2)
  })

  it('notes on ADR.xml a stored procedure that disagrees', async () => {
    await upload({ dp: dp() })

    for (const act of [check, upload]) {
      const { adr: report } = filesOf(await act(conventionalAdr()))
      expect(report!.notes).toEqual([procedureHasIt])
    }
  })

  it('judges both files as they are sent, not what they replace, and notes it on each', async () => {
    await upload({ ...conventionalAdr(), dp: conventional() })

    for (const act of [check, upload]) {
      const files = filesOf(await act({ ...conventionalAdr(), dp: dp() }))
      expect(files.adr!.notes).toEqual([procedureHasIt])
      expect(files.dp!.notes).toEqual([procedureHasIt])
    }
  })
})

describe('who may upload navigation data', () => {
  it('is for a routing editor only', async () => {
    const other = await payload.create({
      collection: 'users',
      data: { email: 'nobody@example.com', password: 'example-password' },
    })
    for (const act of [check, upload]) {
      for (const sent of [
        { dp: texts['dp-first.xml'] },
        { airway: texts['airway-first.xml'] },
        { fix: texts['fix-first.xml'] },
      ]) {
        const answer = await act(sent, other)
        expect(answer.status).toBe(403)
        expect(answer.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
      }
    }
    expect(await procedures()).toEqual([])
  })
})
