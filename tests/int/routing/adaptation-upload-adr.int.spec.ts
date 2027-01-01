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
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
  })
  // Nor about the fixes the ADRs name: with each one stored, no report notes one that isn't.
  for (const fixId of ['ZZOOO', 'ZZQQQ', 'ZZSSS', 'ZZTTT', 'ZZWWW', 'ZZXYZ', 'ZZYYY']) {
    await payload.create({ collection: 'fixes', data: { fixId, region: 'X1' } })
  }
  // Nor, but where they say so, about the criteria the fixtures name.
  await payload.create({
    collection: 'nav-criteria',
    data: { facility: 'ZXX', eramId: 'RNAV-DEPARTURE' },
  })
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
/** Of the class that only a crossing line of both files names. */
const UNDEFINED_LINE_CLASS =
  'Record MADEUP1 names class ZXX XXONLYLINE, which no uploaded ACCriteria.xml defines.'

describe('uploading ADR.xml', () => {
  it('checks without writing, then writes every field and the release', async () => {
    const checked = await check(first())

    expect(checked.status).toBe(200)
    // KDAY, which only a line names, isn't created.
    expect(adrOf(checked)).toEqual({
      release: { version: 't501a501', date: '2027-01-15' },
      records: records({ added: ['MADEUP1', 'MADEUP2'] }),
      airportsCreated: ['KCMH', 'I69', 'KIND'],
      notes: [UNDEFINED_LINE_CLASS],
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
      navRequirements: [{ criteria: { title: 'ZXX RNAV-DEPARTURE' }, priority: 7 }],
      routeString: '.ZZPP4.ZZQQQ..ZZRRR..',
      silentRouteString: null,
      clearanceText: 'INVENTED TEXT',
      procedure: 'ZZPP4',
      airways: ['X902', 'X901'],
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
          classCriteria: [
            { facility: 'NAT', code: 'NATJ', excluded: false },
            { facility: 'ZXX', code: 'XXONLYLINE', excluded: false },
          ],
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
      notes: [
        "Record MADEUP3 is silent and carries clearance text, which ICT doesn't use yet.",
        UNDEFINED_LINE_CLASS,
      ],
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

  it("makes ZID's ADRs, and leaves another center's of the same id", async () => {
    const airport = await payload.create({ collection: 'airports', data: { icao: 'KCMH' } })
    const other = (adrId: string) =>
      payload.create({
        collection: 'adrs',
        data: {
          artcc: 'ZYY',
          adrId,
          airports: [airport.id],
          lowerAltitude: 0,
          upperAltitude: 99900,
          order: 1,
        },
      })
    // One of an id the file has too, and one it lacks.
    const theirs = [await other('MADEUP1'), await other('MADEUP9')]

    expect(adrOf(await upload(first())).records).toEqual(records({ added: ['MADEUP1', 'MADEUP2'] }))

    const after = await adrs()
    expect(after.filter(({ artcc }) => artcc === 'ZID').map(({ adrId }) => adrId)).toEqual([
      'MADEUP1',
      'MADEUP2',
    ])
    for (const { id, updatedAt } of theirs)
      expect(after.find((each) => each.id === id)).toMatchObject({ artcc: 'ZYY', updatedAt })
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

describe('the classes and criteria ADR.xml names', () => {
  type Name = [facility: string, id: string]
  const classFile = (...classes: Name[]) =>
    `<ACCriteria_Records>${classes
      .map(
        ([facility, code]) => `<AircraftClassCriteria>
          <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
          <OwningFacility>${facility}</OwningFacility>
          <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
        </AircraftClassCriteria>`,
      )
      .join('')}</ACCriteria_Records>`
  const criteriaFile = (...criteria: Name[]) =>
    `<IERRCriteria_Records>${criteria
      .map(
        ([facility, id]) => `<IERRCriteriaRec>
          <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>${facility}</OwningFacility>
          <GroupID>Q1</GroupID><GroupFacility>ZYY</GroupFacility>
        </IERRCriteriaRec>`,
      )
      .join('')}
      <IERRGroups><GroupID>Q1</GroupID><OwningFacility>ZYY</OwningFacility></IERRGroups>
    </IERRCriteria_Records>`

  type Named = {
    classes?: [facility: string, code: string, excluded?: boolean][]
    criteria?: Name[]
    /** The classes of its one crossing line. */
    lineClasses?: [facility: string, code: string, excluded?: boolean][]
  }
  /** The names as elements of a record, whose lists are spelled with `kind`. */
  const elements = (kind: 'ADAR' | 'ADR', { classes = [], criteria = [] }: Named) =>
    `${classList(`${kind}ACClassCriteriaList`, classes)}${criteria
      .map(
        ([facility, id]) => `<${kind}IERRCriteria>
          <IERRCriteriaID>${id}</IERRCriteriaID><IERRFacility>${facility}</IERRFacility>
          <RoutePriority>1</RoutePriority>
        </${kind}IERRCriteria>`,
      )
      .join('')}`
  const classList = (list: string, classes: NonNullable<Named['classes']>) =>
    classes
      .map(
        ([facility, code, excluded = false]) => `<${list}>
          <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
          <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
          <IsExcluded>${excluded}</IsExcluded>
        </${list}>`,
      )
      .join('')
  /** An ADR file of one record, QDDEP1, naming these. */
  const adrFile = (named: Named) => `<ADR_Records><!-- Local SITE ID : ZID --><ADRRecord>
    <ADR_ID>QDDEP1</ADR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>
    <ADRAutoRouteAlphas><RouteString>..ZZQQQ..</RouteString></ADRAutoRouteAlphas>
    <ADRTransitionFix><FixName>ZZQQQ</FixName><TFixType>Append</TFixType></ADRTransitionFix>
    <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>
    ${elements('ADR', named)}
    <ADRCrossingLine>
      <CrossingLineID>QDLINE1</CrossingLineID>
      <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude>
      <CrossingLineApplicability>
        <ApplicabilityType>Direct_Route</ApplicabilityType>
      </CrossingLineApplicability>
      <TransitionLineDistance>50</TransitionLineDistance>
      <ADRLineCoordinates>
        <Latitude>10000000N</Latitude><Longitude>020000000W</Longitude>
      </ADRLineCoordinates>
      <ADRLineCoordinates>
        <Latitude>11000000N</Latitude><Longitude>020000000W</Longitude>
      </ADRLineCoordinates>
      ${classList('ADRLineACCCriteriaList', named.lineClasses ?? [])}
    </ADRCrossingLine>
  </ADRRecord></ADR_Records>`
  /** An ADAR file of one record, QDROUTE1, naming these. */
  const adarFile = (named: Named) => `<ADAR_Records><!-- Local SITE ID : ZID --><ADARRecord>
    <ADAR_ID>QDROUTE1</ADAR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>
    <ADARAutoRouteAlphas><RouteString>..ZZQQQ.</RouteString></ADARAutoRouteAlphas>
    <ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
    <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
    ${elements('ADAR', named)}
  </ADARRecord></ADAR_Records>`

  /** What the one ADR holds, each by its facility and id. */
  async function named() {
    const adr = await adrNamed('QDDEP1')
    const classNames = (list: unknown) =>
      ((list ?? []) as { facility: string; code: string }[]).map(
        ({ facility, code }) => `${facility} ${code}`,
      )
    return {
      classes: classNames(adr.aircraftClasses),
      excluded: classNames(adr.excludedAircraftClasses),
      criteria: (adr.navRequirements ?? []).map(
        ({ criteria }) => (criteria as { title: string }).title,
      ),
    }
  }
  /** Every class and criteria stored, but for the one every test starts with. */
  async function rows() {
    const as = { pagination: false, depth: 0 } as const
    const classes = await payload.find({ collection: 'aircraft-classes', sort: 'code', ...as })
    const criteria = await payload.find({ collection: 'nav-criteria', sort: 'title', ...as })
    return {
      classes: classes.docs.map(({ id, facility, code, defined }) => ({
        id,
        name: `${facility} ${code}`,
        defined,
      })),
      criteria: criteria.docs
        .filter(({ title }) => title !== 'ZXX RNAV-DEPARTURE')
        .map(({ id, title, defined }) => ({ id, name: title, defined })),
    }
  }

  it('stores each by facility and id, the excluded classes in a list of their own', async () => {
    const answer = await upload({
      // A code and an id three facilities share, the one named in the middle.
      accriteria: classFile(
        ['ZXX', 'QSHARED'],
        ['ZYY', 'QSHARED'],
        ['ZID', 'QOTHER'],
        ['ZID', 'QSHARED'],
      ),
      ierr: criteriaFile(['ZXX', 'Q-ONE'], ['ZYY', 'Q-ONE'], ['ZID', 'Q-TWO'], ['ZID', 'Q-ONE']),
      adr: adrFile({
        classes: [
          ['ZYY', 'QSHARED'],
          ['ZID', 'QOTHER', true],
        ],
        criteria: [
          ['ZYY', 'Q-ONE'],
          ['ZID', 'Q-TWO'],
        ],
        lineClasses: [
          ['ZYY', 'QSHARED'],
          ['ZID', 'QOTHER', true],
        ],
      }),
    })

    expect(answer.status).toBe(200)
    expect(adrOf(answer).notes).toBeUndefined()
    expect(await named()).toEqual({
      classes: ['ZYY QSHARED'],
      excluded: ['ZID QOTHER'],
      criteria: ['ZYY Q-ONE', 'ZID Q-TWO'],
    })
    expect((await adrNamed('QDDEP1')).crossingLines![0].classCriteria).toMatchObject([
      { facility: 'ZYY', code: 'QSHARED', excluded: false },
      { facility: 'ZID', code: 'QOTHER', excluded: true },
    ])
  })

  it.each<[string, Named, Named]>([
    ['the record excludes a class it didn’t', {}, { classes: [['ZID', 'QCLASS', true]] }],
    [
      'a line excludes a class it included',
      { lineClasses: [['ZID', 'QCLASS']] },
      { lineClasses: [['ZID', 'QCLASS', true]] },
    ],
    [
      'the record names another facility’s criteria of the same id',
      { criteria: [['ZID', 'Q-ONE']] },
      { criteria: [['ZYY', 'Q-ONE']] },
    ],
  ])('says an ADR changed when %s', async (_, before, after) => {
    await upload({
      accriteria: classFile(['ZID', 'QCLASS']),
      ierr: criteriaFile(['ZID', 'Q-ONE'], ['ZYY', 'Q-ONE']),
      adr: adrFile(before),
    })
    const recordsOf = async (named: Named) => adrOf(await upload({ adr: adrFile(named) })).records

    expect(await recordsOf(before)).toEqual(records({ unchanged: ['QDDEP1'] }))
    expect(await recordsOf(after)).toEqual(records({ changed: ['QDDEP1'] }))
    expect(await recordsOf(after)).toEqual(records({ unchanged: ['QDDEP1'] }))
  })

  it('makes one no file defines with its facility and id alone, and warns, until a file does', async () => {
    const adr = adrFile({
      classes: [
        ['ZYY', 'QNOWHERE'],
        ['ZID', 'QNEITHER', true],
      ],
      criteria: [['ZYY', 'Q-NOWHERE']],
      // A line's class is kept as the file writes it: it makes none, and is warned of all the same.
      lineClasses: [
        ['ZYY', 'QNOWHERE'],
        ['ZYY', 'QLINEONLY'],
      ],
    })
    const ofTheLine =
      'Record QDDEP1 names class ZYY QLINEONLY, which no uploaded ACCriteria.xml defines.'
    const notes = [
      'Record QDDEP1 names class ZYY QNOWHERE, which no uploaded ACCriteria.xml defines.',
      'Record QDDEP1 names class ZID QNEITHER, which no uploaded ACCriteria.xml defines.',
      ofTheLine,
      'Record QDDEP1 names criteria ZYY Q-NOWHERE, which no uploaded IERRCriteria.xml defines.',
    ]

    const checked = await check({ adr })
    expect(checked.status).toBe(200)
    expect(adrOf(checked).notes).toEqual(notes)
    expect(await rows()).toEqual({ classes: [], criteria: [] })

    const uploaded = await upload({ adr })
    expect(uploaded.status).toBe(200)
    expect(adrOf(uploaded).notes).toEqual(notes)
    const made = await rows()
    const id = expect.any(String)
    expect(made).toEqual({
      classes: [
        { id, name: 'ZID QNEITHER', defined: false },
        { id, name: 'ZYY QNOWHERE', defined: false },
      ],
      criteria: [{ id, name: 'ZYY Q-NOWHERE', defined: false }],
    })
    // Uploaded again it is the same ADR, and still warns.
    const again = adrOf(await upload({ adr }))
    expect(again.records.unchanged).toEqual(['QDDEP1'])
    expect(again.notes).toEqual(notes)
    expect(await rows()).toEqual(made)

    // The national files fill the same rows, which the ADR still points at.
    await upload({
      accriteria: classFile(['ZYY', 'QNOWHERE'], ['ZID', 'QNEITHER']),
      ierr: criteriaFile(['ZYY', 'Q-NOWHERE']),
    })
    expect(await rows()).toEqual({
      classes: made.classes.map((each) => ({ ...each, defined: true })),
      criteria: made.criteria.map((each) => ({ ...each, defined: true })),
    })
    expect(await named()).toEqual({
      classes: ['ZYY QNOWHERE'],
      excluded: ['ZID QNEITHER'],
      criteria: ['ZYY Q-NOWHERE'],
    })
    expect(adrOf(await upload({ adr })).notes).toEqual([ofTheLine])
    const accriteria = classFile(['ZYY', 'QLINEONLY'])
    expect(adrOf(await upload({ accriteria, adr })).notes).toBeUndefined()
  })

  it('makes once what ADAR.xml names too, and warns for each record', async () => {
    const both: Named = { classes: [['ZYY', 'QNOWHERE']], criteria: [['ZYY', 'Q-NOWHERE']] }
    const sent = { adar: adarFile(both), adr: adrFile(both) }
    const notes = (record: string) => [
      `Record ${record} names class ZYY QNOWHERE, which no uploaded ACCriteria.xml defines.`,
      `Record ${record} names criteria ZYY Q-NOWHERE, which no uploaded IERRCriteria.xml defines.`,
    ]

    for (const act of [check, upload]) {
      const answer = await act(sent)
      expect(answer.status).toBe(200)
      expect(filesOf(answer).adar!.notes).toEqual(notes('QDROUTE1'))
      expect(adrOf(answer).notes).toEqual(notes('QDDEP1'))
    }
    expect(await rows()).toMatchObject({
      classes: [{ name: 'ZYY QNOWHERE' }],
      criteria: [{ name: 'ZYY Q-NOWHERE' }],
    })
  })

  it('keeps and warns of a criteria that the IERRCriteria.xml sent with it drops', async () => {
    // No stored ADR names it: only the one sent does.
    await upload({ ierr: criteriaFile(['ZYY', 'Q-DROPPED'], ['ZYY', 'Q-KEPT']) })
    const before = (await rows()).criteria
    const sent = {
      ierr: criteriaFile(['ZYY', 'Q-KEPT']),
      adr: adrFile({ criteria: [['ZYY', 'Q-DROPPED']] }),
    }

    for (const act of [check, upload]) {
      const files = filesOf(await act(sent))
      expect(files.ierrcriteria!.records).toMatchObject({
        changed: ['ZYY Q-DROPPED'],
        removed: [],
      })
      // The ADR's own report says it, once.
      expect(files.ierrcriteria!.notes).toBeUndefined()
      expect(files.adr!.notes).toEqual([
        'Record QDDEP1 names criteria ZYY Q-DROPPED, which no uploaded IERRCriteria.xml defines.',
      ])
    }
    expect((await rows()).criteria).toEqual([{ ...before[0], defined: false }, before[1]])
  })

  it('points at a class whose filters are not one list', async () => {
    const answer = await upload({
      accriteria: texts['accriteria-carriers.xml'],
      adr: adrFile({
        classes: [
          ['ZXX', 'XXMIXED'],
          ['ZXX', 'XXENGINE'],
        ],
      }),
    })

    expect(answer.status).toBe(200)
    expect(adrOf(answer).notes).toBeUndefined()
    expect((await named()).classes).toEqual(['ZXX XXMIXED', 'ZXX XXENGINE'])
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
    await refused({ adr: '<!-- Local SITE ID : ZID --><ADR_Records/>' }, [
      'That ADR.xml has no routes in it. Nothing was changed.',
    ])
  })

  it('lists every fault together in file order, and writes none of the files sent with it', async () => {
    const adr = changed(
      changed(texts['adr-first.xml'], '>NATK<', '>NATNONE<'),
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
      "Record MADEUP1 names NATNONE, which the CMS can't store as a class.",
      'Record MADEUP2 names no airport.',
    ])
    expect((await payload.count({ collection: 'adars' })).totalDocs).toBe(0)
  })
})
