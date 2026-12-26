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
import { bundleOf, CYCLE, madeUpTables, withProcedureRenamed, type Tables } from './nasr-bundle'

/** The NASR CSV bundle through the adaptation upload's two endpoints, with a made-up bundle. */

let payload: Payload
let editor: User
/** The fixtures' texts, by file name. */
const texts: Record<string, string> = {}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const NASR_FIELD = 'NASR CSV bundle (.zip)'

beforeAll(async () => {
  payload = await testPayload()
  for (const name of ['accriteria-first.xml', 'adr-first.xml']) {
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

/** What is sent: the bundle as tables or as bytes, and the texts of the XML files. */
type Sent = { nasr?: Tables | Uint8Array<ArrayBuffer>; accriteria?: string; adr?: string }

const send = (url: string, { nasr, accriteria, adr }: Sent, user: User) => {
  const formData = new FormData()
  if (accriteria) formData.append('ACCriteria.xml', new File([accriteria], 'ACCriteria.xml'))
  if (adr) formData.append('ADR.xml', new File([adr], 'ADR.xml'))
  if (nasr) {
    const bytes = nasr instanceof Uint8Array ? nasr : bundleOf(nasr)
    formData.append(NASR_FIELD, new File([bytes], 'bundle.zip', { type: 'application/zip' }))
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
/** As `records`, for fixes and arrivals, whose changed and removed are counts. */
const counts = (given: Partial<RecordReport>) => records({ changed: 0, removed: 0, ...given })

const all = async <
  Slug extends 'departure-procedures' | 'airways' | 'fixes' | 'arrival-procedures',
>(
  collection: Slug,
  sort: string | string[],
) => (await payload.find({ collection, sort, depth: 0, pagination: false })).docs
const procedures = () => all('departure-procedures', 'procedureId')
const airways = () => all('airways', 'airwayId')
const fixes = () => all('fixes', ['fixId', 'region'])
const arrivals = () => all('arrival-procedures', 'procedureId')
/** The stored fixes as "id region". */
const fixNames = async () => (await fixes()).map(({ fixId, region }) => `${fixId} ${region}`)
const adaptationData = () => payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
/** What the bundle last recorded, as the fixes' group has it. */
const release = async () => (await adaptationData()).fixes ?? {}
const cdrCodes = async () =>
  (await payload.find({ collection: 'cdrs', sort: 'code', depth: 0, pagination: false })).docs.map(
    ({ code }) => code,
  )

/** The fixes the made-up bundle keeps with no ADR stored. */
const KEPT = [
  'WXFFA X1',
  'WXFFB X1',
  'WXFFC X1',
  'WXFFE X2',
  'WXN X2',
  'WXR X1',
  'WXR X2',
  'WXT X1',
  'WXV X1',
]

/** `adr-first.xml` with the classes it needs. */
const adrFiles = () => ({
  accriteria: texts['accriteria-first.xml'],
  adr: texts['adr-first.xml'],
})

/** `text` with `from` replaced, failing where it isn't there to replace. */
function changed(text: string, from: string | RegExp, to: string) {
  const result = text.replace(from, to)
  if (result === text) throw new Error(`Nothing to replace: ${from}`)
  return result
}

/** Checks and uploads `sent`, expecting this refusal each time and nothing written. */
async function refused(sent: Sent, messages: string[]) {
  for (const act of [check, upload]) {
    const answer = await act(sent)
    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({ errors: messages.map((message) => ({ message })) })
  }
  expect(await procedures()).toEqual([])
  expect(await airways()).toEqual([])
  expect(await fixes()).toEqual([])
  expect(await arrivals()).toEqual([])
  expect(await cdrCodes()).toEqual([])
  expect((await release()).uploadedAt ?? null).toBeNull()
}

describe('uploading the NASR bundle', () => {
  const firstReport = {
    nasr: {
      release: { version: null, date: CYCLE },
      fixes: { records: counts({ added: 9, skipped: 10 }) },
      airways: { records: records({ added: 1, skipped: 3 }) },
      departureProcedures: { records: records({ added: 3, skipped: 2 }) },
      arrivalProcedures: { records: counts({ added: 2, skipped: 1 }) },
      cdrs: { records: records({ added: 2, skipped: 1 }) },
    },
  }

  it('checks without writing, then writes all five collections and records the cycle', async () => {
    const sent = { nasr: madeUpTables() }
    const checked = await check(sent)

    expect(checked.status).toBe(200)
    expect(checked.body.dryRun).toBe(true)
    expect(filesOf(checked)).toEqual(firstReport)
    expect(await procedures()).toEqual([])
    expect(await airways()).toEqual([])
    expect(await fixes()).toEqual([])
    expect(await arrivals()).toEqual([])
    expect((await release()).uploadedAt ?? null).toBeNull()

    const uploaded = await upload(sent)
    expect(uploaded.body.dryRun).toBe(false)
    expect(filesOf(uploaded)).toEqual(firstReport)

    expect(await fixNames()).toEqual(KEPT)
    expect((await fixes()).find(({ fixId }) => fixId === 'WXV')).toMatchObject({
      region: 'X1',
      kind: 'VOR',
      name: 'WEXVILLE',
      latitude: 10.5,
      longitude: 20.5,
      inArea: true,
    })
    expect((await fixes()).find(({ fixId }) => fixId === 'WXFFE')).toMatchObject({ inArea: false })
    expect(await airways()).toMatchObject([
      {
        airwayId: 'WX901',
        fixes: [
          { fixId: 'WXFFA', region: 'X1' },
          { fixId: 'WXV', region: 'X1' },
          { fixId: 'ZZFAR', region: 'X2' },
        ],
      },
    ])
    const [full, single, vectored, ...others] = await procedures()
    expect(others).toEqual([])
    expect(full).toMatchObject({
      procedureId: 'WXDEP1',
      rnav: true,
      commonRoute: [
        { fixId: 'WXFFA', region: 'X1' },
        { fixId: 'WXFFB', region: 'X1' },
      ],
      airports: [
        {
          airport: 'KXAA',
          runwayTransitions: [
            {
              transitionId: 'RW09',
              fixes: [
                { fixId: 'WXFFC', region: 'X1' },
                { fixId: 'WXFFA', region: 'X1' },
              ],
            },
            { transitionId: 'RW27L' },
          ],
        },
        { airport: 'XB1', runwayTransitions: [] },
      ],
      transitions: [{ transitionId: 'WXR' }, { transitionId: 'WXT' }],
    })
    expect(single).toMatchObject({ procedureId: 'WXONE2', rnav: false })
    expect(vectored).toMatchObject({
      procedureId: 'WXVEC3',
      rnav: false,
      commonRoute: [],
      airports: [{ airport: 'KXAA' }, { airport: 'XB1' }],
      transitions: [],
    })
    // Arrivals are the country's, by name.
    expect(await arrivals()).toMatchObject([
      { procedureId: 'WXARR2', rnav: true, airports: ['XAA', 'XB1'] },
      { procedureId: 'WXARS1', rnav: false, airports: ['QQQ'] },
    ])
    // A procedure creates no airport.
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(0)

    // The CDRs departing ZID, from the bundle's own file.
    expect(await cdrCodes()).toEqual(['XAAXBBN1', 'XAAXCCN2'])

    // Each thing the bundle supplies has the cycle, when and by whom; ERAM's files have nothing.
    const data = await adaptationData()
    for (const key of [
      'fixes',
      'airways',
      'departureProcedures',
      'arrivalProcedures',
      'cdrs',
    ] as const) {
      expect(data[key]).toMatchObject({ releaseDate: CYCLE, uploadedBy: editor.id })
      expect(data[key]?.releaseVersion ?? null).toBeNull()
      expect(data[key]?.uploadedAt).toEqual(expect.any(String))
    }
    expect(data.adr?.uploadedAt ?? null).toBeNull()
  })

  it('reports everything unchanged, and writes no row, for the same bundle again', async () => {
    await upload({ nasr: madeUpTables() })
    const before = [await fixes(), await airways(), await procedures(), await arrivals()]

    expect(filesOf(await upload({ nasr: madeUpTables() }))).toEqual({
      nasr: {
        release: { version: null, date: CYCLE },
        fixes: { records: counts({ unchanged: 9, skipped: 10 }) },
        airways: { records: records({ unchanged: 1, skipped: 3 }) },
        departureProcedures: { records: records({ unchanged: 3, skipped: 2 }) },
        arrivalProcedures: { records: counts({ unchanged: 2, skipped: 1 }) },
        cdrs: { records: records({ unchanged: 2, skipped: 1 }) },
      },
    })
    expect([await fixes(), await airways(), await procedures(), await arrivals()]).toEqual(before)
  })

  it('adds, changes and removes CDRs on a later bundle, a check first', async () => {
    await upload({ nasr: madeUpTables() })

    // XAAXBBN1 now needs no coordination, XAAXCCN2 leaves ZID and the other center's becomes ZID's.
    const tables = madeUpTables()
    const [changed, gone, added] = tables['CDR.csv']
    changed.CoordReq = 'N'
    gone.DCNTR = 'ZXX'
    added.DCNTR = 'ZID'
    const expected = {
      records: records({
        added: 1,
        changed: ['XAAXBBN1'],
        removed: ['XAAXCCN2'],
        skipped: 1,
      }),
    }

    expect(filesOf(await check({ nasr: tables })).nasr!.cdrs).toEqual(expected)
    expect(await cdrCodes()).toEqual(['XAAXBBN1', 'XAAXCCN2'])

    expect(filesOf(await upload({ nasr: tables })).nasr!.cdrs).toEqual(expected)
    expect(await cdrCodes()).toEqual(['XAAXBBN1', 'XDDXBBN8'])
  })

  it('adds, changes and removes on a later bundle, a check first', async () => {
    await upload({ nasr: madeUpTables() })
    const before = await fixes()

    // WXFFB leaves the bundle, WXFFC moves, WXFFD comes into the margin; an arrival goes and one
    // changes; the single-body procedure turns RNAV and the vectored one leaves ZID.
    const tables = madeUpTables()
    tables['FIX_BASE.csv'] = tables['FIX_BASE.csv'].filter((row) => row.FIX_ID !== 'WXFFB')
    tables['FIX_BASE.csv'].find((row) => row.FIX_ID === 'WXFFC')!.LONG_DECIMAL = 21.25
    tables['FIX_BASE.csv'].find((row) => row.FIX_ID === 'WXFFD')!.LAT_DECIMAL = 12.5
    tables['STAR_BASE.csv'] = tables['STAR_BASE.csv'].slice(0, 1)
    tables['STAR_BASE.csv'][0].SERVED_ARPT = 'XAA'
    tables['DP_BASE.csv'][1].RNAV_FLAG = 'Y'
    tables['DP_BASE.csv'][2].ARTCC = 'ZXX'
    const expected = {
      fixes: { records: counts({ added: 1, changed: 1, unchanged: 7, removed: 1, skipped: 9 }) },
      airways: { records: records({ unchanged: 1, skipped: 3 }) },
      departureProcedures: {
        records: records({ changed: ['WXONE2'], unchanged: 1, removed: ['WXVEC3'], skipped: 3 }),
      },
      arrivalProcedures: { records: counts({ changed: 1, removed: 1 }) },
    }

    expect(filesOf(await check({ nasr: tables })).nasr).toMatchObject(expected)
    expect(await fixes()).toEqual(before)

    expect(filesOf(await upload({ nasr: tables })).nasr).toMatchObject(expected)
    expect(await fixNames()).toEqual(
      [...KEPT.filter((name) => name !== 'WXFFB X1'), 'WXFFD X1'].sort(),
    )
    const moved = (await fixes()).find(({ fixId }) => fixId === 'WXFFC')!
    expect(moved.longitude).toBe(21.25)
    expect(moved.id).toBe(before.find(({ fixId }) => fixId === 'WXFFC')!.id)
    expect((await procedures()).map(({ procedureId, rnav }) => [procedureId, rnav])).toEqual([
      ['WXDEP1', true],
      ['WXONE2', true],
    ])
    expect(await arrivals()).toMatchObject([{ procedureId: 'WXARR2', airports: ['XAA'] }])
  })

  it('removes an airway whose fixes are no longer kept', async () => {
    await upload({ nasr: madeUpTables() })
    const tables = madeUpTables()
    // WX901 keeps only the point that isn't a kept fix; Hawaii's WX901 goes with the rest.
    tables['AWY_SEG_ALT.csv'] = tables['AWY_SEG_ALT.csv'].filter(
      (row) => row.AWY_ID !== 'WX901' || row.FROM_POINT === 'ZZFAR',
    )

    expect(filesOf(await upload({ nasr: tables })).nasr!.airways.records).toEqual(
      records({ removed: ['WX901'], skipped: 3 }),
    )
    expect(await airways()).toEqual([])
  })

  it('replaces the rows the ERAM files left', async () => {
    const below = { overrideAccess: true } as const
    // As `Fix.xml`, `Airway.xml` and `DP.xml` wrote them: one fix the bundle also has, one it
    // doesn't, an ERAM-only airway and procedure, and a procedure of a name the bundle has.
    const kept = await payload.create({
      collection: 'fixes',
      data: { fixId: 'WXFFA', region: 'X1', kind: 'WAYPOINT', name: 'WXFFA', inArea: true },
      ...below,
    })
    await payload.create({
      collection: 'fixes',
      data: { fixId: 'WXV013042', region: 'X1', kind: 'WAYPOINT', name: 'WXV013042' },
      ...below,
    })
    await payload.create({ collection: 'airways', data: { airwayId: 'WXLOC1' }, ...below })
    await payload.create({
      collection: 'departure-procedures',
      data: { procedureId: 'WXLOC7' },
      ...below,
    })
    const renumbered = await payload.create({
      collection: 'departure-procedures',
      data: { procedureId: 'WXVEC3', commonRoute: [{ fixId: 'WXV', region: 'X1' }] },
      ...below,
    })

    expect(filesOf(await upload({ nasr: madeUpTables() })).nasr).toMatchObject({
      fixes: { records: counts({ added: 8, changed: 1, removed: 1, skipped: 10 }) },
      airways: { records: records({ added: 1, removed: ['WXLOC1'], skipped: 3 }) },
      departureProcedures: {
        records: records({ added: 2, changed: ['WXVEC3'], removed: ['WXLOC7'], skipped: 2 }),
      },
    })
    expect(await fixNames()).toEqual(KEPT)
    const fix = (await fixes()).find(({ id }) => id === kept.id)!
    expect(fix).toMatchObject({ fixId: 'WXFFA', latitude: 11, longitude: 21 })
    const procedure = (await procedures()).find(({ id }) => id === renumbered.id)!
    expect(procedure.commonRoute).toEqual([])
    expect((await airways()).map(({ airwayId }) => airwayId)).toEqual(['WX901'])
  })
})

describe('a fix outside the area that an ADR names', () => {
  it('is kept where the ADR is stored, as a transition fix or a line’s', async () => {
    await upload(adrFiles())

    const { nasr } = filesOf(await upload({ nasr: madeUpTables() }))
    expect(nasr!.fixes.records).toEqual(counts({ added: 10, skipped: 9 }))
    expect((await fixes()).find(({ fixId }) => fixId === 'ZZTTT')).toMatchObject({
      region: 'X2',
      inArea: false,
    })
  })

  it('is kept where the ADR comes in the same upload, and dropped once no ADR names it', async () => {
    await upload({ ...adrFiles(), nasr: madeUpTables() })
    expect(await fixNames()).toContain('ZZTTT X2')

    const adr = texts['adr-first.xml'].replaceAll('ZZTTT', 'ZZNOT')
    const { nasr } = filesOf(await upload({ ...adrFiles(), adr, nasr: madeUpTables() }))
    expect(nasr!.fixes.records).toEqual(counts({ unchanged: 9, removed: 1, skipped: 10 }))
    expect(await fixNames()).toEqual(KEPT)
  })
})

describe('the note of fixes an ADR names that are not stored', () => {
  const NOT_STORED = (names: string[]) =>
    `${names.length} fixes named here are not stored: ${names.join(', ')}. Upload the NASR bundle again to add them.`

  it('is on ADR.xml for every fix where nothing is stored', async () => {
    for (const act of [check, upload]) {
      expect(filesOf(await act(adrFiles())).adr!.notes).toContain(
        NOT_STORED(['ZZQQQ', 'ZZSSS', 'ZZTTT', 'ZZWWW', 'ZZXYZ']),
      )
    }
  })

  it('is on ADR.xml for those the bundle sent with it doesn’t have', async () => {
    // The bundle has ZZTTT and no other; a point ERAM computes is in no bundle.
    for (const act of [check, upload]) {
      const files = filesOf(await act({ ...adrFiles(), nasr: madeUpTables() }))
      expect(files.adr!.notes).toContain(NOT_STORED(['ZZQQQ', 'ZZSSS', 'ZZWWW', 'ZZXYZ']))
      expect(files.nasr!.fixes).not.toHaveProperty('notes')
    }
  })

  it('is judged by the stored fixes where no bundle is sent', async () => {
    await upload({ ...adrFiles(), nasr: madeUpTables() })

    expect(filesOf(await upload(adrFiles())).adr!.notes).toContain(
      NOT_STORED(['ZZQQQ', 'ZZSSS', 'ZZWWW', 'ZZXYZ']),
    )
  })

  it('names one fix in the singular, and is absent where every one is stored', async () => {
    const tables = madeUpTables()
    for (const name of ['ZZQQQ', 'ZZSSS', 'ZZWWW']) {
      tables['FIX_BASE.csv'].push({ ...tables['FIX_BASE.csv'][5], FIX_ID: name })
    }
    const one = filesOf(await upload({ ...adrFiles(), nasr: tables }))
    expect(one.adr!.notes).toContain(
      '1 fix named here is not stored: ZZXYZ. Upload the NASR bundle again to add it.',
    )

    tables['FIX_BASE.csv'].push({ ...tables['FIX_BASE.csv'][5], FIX_ID: 'ZZXYZ' })
    const none = filesOf(await upload({ ...adrFiles(), nasr: tables }))
    expect(none.adr?.notes ?? []).toEqual([])
  })
})

describe('the RNAV cross-check of ADRs and procedures', () => {
  /** MADEUP1 has RNAV-DEPARTURE and leaves by ZZPP4, which the bundle here has, RNAV or not. */
  const bundle = (rnav: 'Y' | 'N') => {
    const tables = withProcedureRenamed(madeUpTables(), 'WXDEP1', 'ZZPP4')
    tables['DP_BASE.csv'][0].RNAV_FLAG = rnav
    return tables
  }
  const conventionalAdr = () => ({
    ...adrFiles(),
    adr: changed(texts['adr-first.xml'], /<ADRIERRCriteria>[\s\S]*?<\/ADRIERRCriteria>/, ''),
  })
  const adrHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the ADR has it.'
  const procedureHasIt = 'ADR MADEUP1 and procedure ZZPP4 disagree on RNAV: the procedure has it.'
  const disagreements = (notes: string[] | undefined) =>
    (notes ?? []).filter((note) => note.includes('disagree on RNAV'))

  it('says nothing where they agree, or the ADR’s procedure isn’t stored', async () => {
    // The made-up bundle as it is has no ZZPP4.
    const apart = filesOf(await upload({ ...adrFiles(), nasr: madeUpTables() }))
    expect(disagreements(apart.adr!.notes)).toEqual([])
    expect(apart.nasr!.departureProcedures).not.toHaveProperty('notes')

    const both = filesOf(await upload({ ...adrFiles(), nasr: bundle('Y') }))
    expect(disagreements(both.adr!.notes)).toEqual([])
    expect(both.nasr!.departureProcedures).not.toHaveProperty('notes')
  })

  it('notes on the procedures a stored ADR that disagrees, and refuses nothing', async () => {
    await upload(adrFiles())

    for (const act of [check, upload]) {
      const { nasr } = filesOf(await act({ nasr: bundle('N') }))
      expect(nasr!.departureProcedures.notes).toEqual([adrHasIt])
    }
    expect(await procedures()).toHaveLength(3)
  })

  it('notes on ADR.xml a stored procedure that disagrees', async () => {
    await upload({ nasr: bundle('Y') })

    for (const act of [check, upload]) {
      const { adr } = filesOf(await act(conventionalAdr()))
      expect(disagreements(adr!.notes)).toEqual([procedureHasIt])
    }
  })

  it('judges both as they are sent, not what they replace, and notes it on each', async () => {
    await upload({ ...conventionalAdr(), nasr: bundle('N') })

    for (const act of [check, upload]) {
      const files = filesOf(await act({ ...conventionalAdr(), nasr: bundle('Y') }))
      expect(disagreements(files.adr!.notes)).toEqual([procedureHasIt])
      expect(files.nasr!.departureProcedures.notes).toEqual([procedureHasIt])
    }
  })
})

describe('a bundle refused', () => {
  const NOTHING = 'That NASR bundle has nothing for ZID in it. Nothing was changed.'

  it('is one that is not a zip', async () => {
    await refused({ nasr: new TextEncoder().encode('<Fix_Records/>') }, [
      'That is not a NASR CSV bundle: FIX_BASE.csv is missing.',
    ])
  })

  it('is one without one of its files', async () => {
    await refused({ nasr: bundleOf(madeUpTables(), ['DP_RTE.csv']) }, [
      'That is not a NASR CSV bundle: DP_RTE.csv is missing.',
    ])
  })

  it('is one with nothing for ZID: no boundary, no procedure, no fix', async () => {
    const noBoundary = madeUpTables()
    noBoundary['ARB_SEG.csv'] = []
    await refused({ nasr: noBoundary }, [NOTHING])

    const noProcedure = madeUpTables()
    noProcedure['DP_BASE.csv'] = noProcedure['DP_BASE.csv'].slice(3)
    await refused({ nasr: noProcedure }, [NOTHING])

    const noFix = madeUpTables()
    noFix['FIX_BASE.csv'] = []
    await refused({ nasr: noFix }, [NOTHING])
  })

  it('is one with a kept fix whose position can’t be read, naming each', async () => {
    const tables = madeUpTables()
    tables['FIX_BASE.csv'].find((row) => row.FIX_ID === 'WXFFE')!.LAT_DECIMAL = 'north'
    tables['NAV_BASE.csv'].find((row) => row.NAV_ID === 'WXT')!.LONG_DECIMAL = ''

    await refused({ nasr: tables }, [
      "Fix WXFFE has a position the CMS can't read.",
      "Fix WXT has a position the CMS can't read.",
    ])
  })

  it('takes the files sent with it down too', async () => {
    const answer = await upload({ ...adrFiles(), nasr: new Uint8Array([1, 2, 3]) })

    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({
      errors: [{ message: 'That is not a NASR CSV bundle: FIX_BASE.csv is missing.' }],
    })
    expect((await payload.count({ collection: 'adrs' })).totalDocs).toBe(0)
  })
})

describe('who may upload the NASR bundle', () => {
  it('is a routing editor only', async () => {
    const other = await payload.create({
      collection: 'users',
      data: { email: 'nobody@example.com', password: 'example-password' },
    })
    for (const act of [check, upload]) {
      const answer = await act({ nasr: madeUpTables() }, other)
      expect(answer.status).toBe(403)
      expect(answer.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
    }
    expect(await fixes()).toEqual([])
    expect(await arrivals()).toEqual([])
  })
})
