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

/** `DP.xml` and `Airway.xml` through the adaptation upload's two endpoints, with made-up files. */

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
type Sent = { accriteria?: string; adr?: string; dp?: string; airway?: string }
const NAMES: Record<keyof Sent, string> = {
  accriteria: 'ACCriteria.xml',
  adr: 'ADR.xml',
  dp: 'DP.xml',
  airway: 'Airway.xml',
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
const release = async (key: 'dp' | 'airway') =>
  (await payload.findGlobal({ slug: 'adaptation-data', depth: 0 }))[key] ?? {}

const storeFix = (fixId: string, region: string) =>
  payload.create({ collection: 'fixes', data: { fixId, region }, overrideAccess: true })

/** Checks and uploads `sent`, expecting this refusal each time and nothing written. */
async function refused(sent: Sent, messages: string[]) {
  for (const act of [check, upload]) {
    const answer = await act(sent)
    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({ errors: messages.map((message) => ({ message })) })
  }
  expect(await procedures()).toEqual([])
  expect(await airways()).toEqual([])
  expect((await release('dp')).uploadedAt ?? null).toBeNull()
  expect((await release('airway')).uploadedAt ?? null).toBeNull()
}

describe('uploading DP.xml', () => {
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

describe('the RNAV cross-check of ADRs and procedures', () => {
  /** MADEUP1 has RNAV-DEPARTURE and leaves by this procedure, which has it too. */
  const dp = () => texts['dp-first.xml'].replaceAll('>WXDEP1<', '>ZZPP4<')
  const conventional = () => changed(dp(), '>RNAV-DEPARTURE<', '>TST-OTHER<')
  const adr = () => ({ accriteria: texts['accriteria-first.xml'], adr: texts['adr-first.xml'] })
  const conventionalAdr = () => ({
    ...adr(),
    adr: changed(texts['adr-first.xml'], /<ADRIERRCriteria>[\s\S]*?<\/ADRIERRCriteria>/, ''),
  })
  const adrHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the ADR has it.'
  const procedureHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the procedure has it.'

  it('says nothing where they agree, or the ADR’s procedure isn’t stored', async () => {
    expect(filesOf(await upload(adr())).adr).not.toHaveProperty('notes')
    expect(filesOf(await upload({ dp: texts['dp-first.xml'] })).dp).not.toHaveProperty('notes')
    const both = filesOf(await upload({ ...adr(), dp: dp() }))
    expect(both.adr).not.toHaveProperty('notes')
    expect(both.dp).not.toHaveProperty('notes')
  })

  it('notes on DP.xml a stored ADR that disagrees, and refuses nothing', async () => {
    await upload(adr())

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
      for (const sent of [{ dp: texts['dp-first.xml'] }, { airway: texts['airway-first.xml'] }]) {
        const answer = await act(sent, other)
        expect(answer.status).toBe(403)
        expect(answer.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
      }
    }
    expect(await procedures()).toEqual([])
  })
})
