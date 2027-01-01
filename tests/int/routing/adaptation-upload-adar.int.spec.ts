import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { NOT_ALLOWED_MESSAGE, type AdaptationReport } from '@/routing/adaptation/form'
import { ALTITUDE_ORDER_MESSAGE, ROUTE_STRING_MESSAGE } from '@/routing/route'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { removeUploads } from '../partners/helpers'
import { listOf, stubList } from './ourairports'

/** ADAR.xml through the adaptation upload's two endpoints, with made-up files. */

let payload: Payload
let editor: User
let noRole: User

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function account(
  email: string,
  roles: User['roles'] = [],
  artccs: string[] = [],
): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles, artccs },
  })
}

beforeEach(async () => {
  // These tests are not about the OurAirports lookup: its list has no airports in it.
  stubList(listOf([]))
  await removeUploads(payload)
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'], ['ZID'])
  noRole = await account('nobody@example.com')
})

/** What is sent: a fixture's file name, or the text of a file made on the spot. */
type What = string | { text: string }
type Sent = { airport?: What; accriteria?: What; ierrcriteria?: What; adar?: What }

async function form({ airport, accriteria, ierrcriteria, adar }: Sent): Promise<FormData> {
  const data = new FormData()
  const add = async (name: string, what: What | undefined) => {
    if (what === undefined) return
    const text =
      typeof what === 'string' ? await readFile(path.join(fixtures, what), 'utf8') : what.text
    data.append(name, new File([text], name, { type: 'text/xml' }))
  }
  await add('Airport.xml', airport)
  await add('ACCriteria.xml', accriteria)
  await add('IERRCriteria.xml', ierrcriteria)
  await add('ADAR.xml', adar)
  return data
}

const send = async (endpoint: string, sent: Sent, user: User | null = editor) =>
  callEndpoint(payload, endpoint, {
    method: 'post',
    token: null,
    user: user ?? undefined,
    formData: await form(sent),
  })
const check = (sent: Sent, user?: User | null) =>
  send('/routing/adaptation-upload/check', sent, user)
const upload = (sent: Sent, user?: User | null) => send('/routing/adaptation-upload', sent, user)

/** The ADAR part of an answer. */
const adarOf = (answer: { body: unknown }) => (answer.body as AdaptationReport).files.adar!

const everything = {
  airport: 'airport-first.xml',
  accriteria: 'accriteria-first.xml',
  adar: 'adar-first.xml',
}

async function routes() {
  const { docs } = await payload.find({
    collection: 'adars',
    sort: 'adarId',
    depth: 1,
    pagination: false,
  })
  return docs
}
const routeNamed = async (adarId: string) =>
  (await routes()).find((each) => each.adarId === adarId)!
async function airportCodes() {
  const { docs } = await payload.find({ collection: 'airports', sort: 'code', depth: 0 })
  return docs.map((each) => each.code)
}
const codesOf = (list: unknown) =>
  ((list ?? []) as { code?: string }[]).map((each) => each.code).sort()

const SITE = '<!-- Local SITE ID : ZID -->'

/** An ADAR file of one record sent to every class, such as an upload with no classes needs. */
const anyAircraft = {
  text: `<ADAR_Records>${SITE}
    <ADARRecord>
      <ADAR_ID>TSTX</ADAR_ID>
      <UpperAltitude>99900</UpperAltitude>
      <LowerAltitude>0</LowerAltitude>
      <Order>1</Order>
      <ADARAutoRouteAlphas><RouteString>..ZZXXX.</RouteString></ADARAutoRouteAlphas>
      <ADARArrivalList><AirportID>KORD</AirportID></ADARArrivalList>
      <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
      <ADARACClassCriteriaList>
        <AircraftClassCriteriaID>NATALL</AircraftClassCriteriaID>
        <IsExcluded>false</IsExcluded>
      </ADARACClassCriteriaList>
    </ADARRecord>
  </ADAR_Records>`,
}

describe('uploading ADAR.xml', () => {
  it('takes the three files together, in one go, on an empty database', async () => {
    const checked = await check(everything)

    expect(checked.status).toBe(200)
    expect(adarOf(checked)).toEqual({
      release: { version: 't301a301', date: '2027-01-15' },
      records: {
        added: ['TSTA', 'TSTB', 'TSTC'],
        changed: [],
        unchanged: [],
        editedByHand: [],
        removed: [],
        skipped: 0,
      },
      airportsCreated: [],
      notes: [
        'Record TSTA names criteria ZXX RNAV-DEPARTURE, which no uploaded IERRCriteria.xml defines.',
        'Record TSTB names criteria ZXX POINT-TO-POINT, which no uploaded IERRCriteria.xml defines.',
      ],
      leftOut: [{ reason: 'A navigation criteria no uploaded file defines', count: 2 }],
    })
    expect(await routes()).toEqual([])
    expect(await airportCodes()).toEqual([])

    const uploaded = await upload(everything)

    expect(uploaded.status).toBe(200)
    expect(adarOf(uploaded)).toMatchObject({
      records: { added: ['TSTA', 'TSTB', 'TSTC'], changed: [], unchanged: [], removed: [] },
      airportsCreated: [],
    })
    // Every airport of Airport.xml: S12, another center's that no route names, among them.
    expect(await airportCodes()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD', 'S12'])

    const first = await routeNamed('TSTA')
    expect(first).toMatchObject({
      source: 'adar',
      routeString: '..ZZAAA..ZZBBB.',
      lowerAltitude: 0,
      upperAltitude: 99900,
      order: 5,
      autoRouteLimit: 700,
      faaComment: 'Invented comment for the first test route.',
      editedSinceUpload: false,
    })
    expect(first.publicId).toBeTruthy()
    expect(codesOf(first.departures)).toEqual(['KCMH', 'KIND'])
    expect(codesOf(first.arrivals)).toEqual(['KORD'])
    expect(codesOf(first.aircraftClasses)).toEqual(['NATJ'])
    expect(first.navRequirements).toMatchObject([
      { criteria: { title: 'ZXX RNAV-DEPARTURE' }, priority: 1 },
    ])

    const second = await routeNamed('TSTB')
    // NATALL names no class.
    expect(second.aircraftClasses).toEqual([])
    expect(second).toMatchObject({ faaComment: '', autoRouteLimit: null, order: 6 })
    expect(second.navRequirements).toMatchObject([
      { criteria: { title: 'ZXX POINT-TO-POINT' }, priority: 2 },
    ])
    expect(codesOf((await routeNamed('TSTC')).aircraftClasses)).toEqual(['NATJ', 'NATK'])

    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.centerReleases).toMatchObject([
      {
        artcc: 'ZID',
        file: 'adar',
        releaseVersion: 't301a301',
        releaseDate: '2027-01-15',
        uploadedBy: editor.id,
      },
    ])
  })

  it('creates an airport it does not have with one identifier, and reports it', async () => {
    await upload({ accriteria: 'accriteria-first.xml' })

    const checked = await check({ adar: 'adar-first.xml' })
    expect(adarOf(checked).airportsCreated?.sort()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD'])
    expect(await airportCodes()).toEqual([])

    const uploaded = await upload({ adar: 'adar-first.xml' })
    expect(adarOf(uploaded).airportsCreated).toHaveLength(5)
    const { docs } = await payload.find({ collection: 'airports', pagination: false, depth: 0 })
    const byCode = Object.fromEntries(docs.map((each) => [each.code, each]))
    expect(byCode.KDAY).toMatchObject({ icao: 'KDAY', faa: null, name: null })
    expect(byCode.I69).toMatchObject({ icao: null, faa: 'I69', editedSinceUpload: false })
    expect(codesOf((await routeNamed('TSTB')).arrivals)).toEqual(['KDAY'])
  })

  it('replaces a changed route, adds, removes and keeps what the file does not own', async () => {
    await upload(everything)
    const kept = await routeNamed('TSTA')
    const stored = (await payload.find({ collection: 'airports', depth: 0 })).docs
    const kcmh = stored.find((each) => each.code === 'KCMH')!
    const kind = stored.find((each) => each.code === 'KIND')!
    // A person's own notes, and edits to the two routes the next file changes and drops.
    await payload.update({
      collection: 'adars',
      id: kept.id,
      data: { adminComment: 'Keep this note.', order: 9 },
    })
    const dropped = await routeNamed('TSTB')
    await payload.update({ collection: 'adars', id: dropped.id, data: { order: 8 } })
    const manual = await payload.create({
      collection: 'adars',
      data: {
        source: 'manual',
        artcc: 'ZID',
        routeString: '..MANUAL.',
        lowerAltitude: 0,
        upperAltitude: 99900,
        departures: [kcmh.id],
        arrivals: [kind.id],
        order: 1,
      },
    })
    expect((await routeNamed('TSTA')).editedSinceUpload).toBe(true)

    const checked = await check({ adar: 'adar-second.xml' })
    expect(adarOf(checked)).toEqual({
      release: { version: 't302a302', date: '2027-02-12' },
      records: {
        added: ['TSTD'],
        changed: ['TSTA'],
        unchanged: ['TSTC'],
        editedByHand: ['TSTA: ..ZZAAA..ZZBBB.', 'TSTB: ..ZZCCC..ZZDDD.'],
        removed: ['TSTB'],
        skipped: 0,
      },
      airportsCreated: ['XYZ'],
      notes: [
        'Record TSTA names criteria ZXX RNAV-ARRIVAL, which no uploaded IERRCriteria.xml defines.',
      ],
      leftOut: [{ reason: 'A navigation criteria no uploaded file defines', count: 1 }],
    })
    expect(await routes()).toHaveLength(4)

    const uploaded = await upload({ adar: 'adar-second.xml' })
    expect(uploaded.status).toBe(200)
    expect(adarOf(uploaded).records).toEqual(adarOf(checked).records)

    const after = await routes()
    expect(after.map((each) => each.adarId ?? '').sort()).toEqual(['', 'TSTA', 'TSTC', 'TSTD'])
    const changed = await routeNamed('TSTA')
    // The same record and the same public id, every field of the file's, the note kept.
    expect(changed.id).toBe(kept.id)
    expect(changed.publicId).toBe(kept.publicId)
    expect(changed).toMatchObject({
      routeString: '..ZZAAA..ZZFFF.',
      order: 5,
      faaComment: 'Invented comment, revised.',
      adminComment: 'Keep this note.',
      editedSinceUpload: false,
    })
    expect(changed.navRequirements).toMatchObject([
      { criteria: { title: 'ZXX RNAV-ARRIVAL' }, priority: 3 },
    ])
    expect((await routeNamed('TSTD')).editedSinceUpload).toBe(false)
    // The manual route, and every airport and class, are left.
    expect(await payload.findByID({ collection: 'adars', id: manual.id })).toMatchObject({
      routeString: '..MANUAL.',
      source: 'manual',
    })
    expect(await airportCodes()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD', 'S12', 'XYZ'])
    expect((await payload.find({ collection: 'aircraft-classes', depth: 0 })).docs).toHaveLength(5)
    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.centerReleases).toMatchObject([{ releaseVersion: 't302a302' }])
  })

  it("makes ZID's routes, and leaves another center's of the same id", async () => {
    const airport = await payload.create({ collection: 'airports', data: { icao: 'KCMH' } })
    const other = (adarId: string) =>
      payload.create({
        collection: 'adars',
        data: {
          source: 'adar',
          artcc: 'ZYY',
          adarId,
          routeString: '..ZZYYY.',
          departures: [airport.id],
          arrivals: [airport.id],
          order: 1,
        } as never,
      })
    // One of an id the file has too, and one it lacks.
    const theirs = [await other('TSTA'), await other('TSTZ')]

    const uploaded = await upload(everything)

    expect(adarOf(uploaded).records).toMatchObject({ added: ['TSTA', 'TSTB', 'TSTC'], removed: [] })
    const after = await routes()
    expect(after.filter(({ artcc }) => artcc === 'ZID').map(({ adarId }) => adarId)).toEqual([
      'TSTA',
      'TSTB',
      'TSTC',
    ])
    for (const { id, updatedAt } of theirs)
      expect(after.find((each) => each.id === id)).toMatchObject({ artcc: 'ZYY', updatedAt })
  })

  it('writes a route the file leaves as it is only to clear its mark', async () => {
    await upload(everything)
    const route = await routeNamed('TSTC')
    await payload.update({ collection: 'adars', id: route.id, data: { order: 20 } })
    await payload.update({ collection: 'adars', id: route.id, data: { order: 7 } })
    expect((await routeNamed('TSTC')).editedSinceUpload).toBe(true)

    const uploaded = await upload({ adar: 'adar-second.xml' })

    expect(adarOf(uploaded).records).toMatchObject({
      unchanged: ['TSTC'],
      editedByHand: [],
    })
    expect((await routeNamed('TSTC')).editedSinceUpload).toBe(false)
  })

  it('refuses a file that is not an ADAR file', async () => {
    const answer = await upload({ adar: 'not-accriteria.xml' })

    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({
      errors: [{ message: "That isn't an ADAR file: its root element is <Airport_Records>." }],
    })
  })

  describe('refusing the whole file', () => {
    const faults = [
      'Record BADCLASS names class NATZ without its facility.',
      "Record EXCLUDED excludes NATALL, which the CMS can't store as a class.",
      'Record BADIERR names criteria SOMETHING-ELSE without its facility.',
      'ADAR_ID TWICE appears twice.',
      `Record BADRULES: ${ROUTE_STRING_MESSAGE}`,
      `Record BADRULES: ${ALTITUDE_ORDER_MESSAGE}`,
    ].map((message) => ({ message }))

    it.each([
      ['a check', check],
      ['an upload', upload],
    ])('lists every fault in %s, and writes nothing, whatever it came with', async (_, act) => {
      const answer = await act({
        airport: 'airport-first.xml',
        accriteria: 'accriteria-first.xml',
        adar: 'adar-faults.xml',
      })

      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ errors: faults })
      expect(await routes()).toEqual([])
      expect(await airportCodes()).toEqual([])
      expect((await payload.find({ collection: 'aircraft-classes' })).docs).toEqual([])
      const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
      for (const release of [global.airport, global.accriteria]) {
        expect(release?.uploadedAt ?? null).toBeNull()
      }
      expect(global.centerReleases ?? []).toEqual([])
    })
  })

  describe('refusing a file with no routes in it', () => {
    const message = 'That ADAR.xml has no routes in it. Nothing was changed.'

    it.each([
      ['a check', check],
      ['an upload', upload],
    ])('is refused in %s, and the routes and the other files stay as they were', async (_, act) => {
      await upload(everything)
      const before = (await routes()).map((each) => each.adarId)
      expect(before).toHaveLength(3)
      const releases = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })

      for (const empty of [`<ADAR_Records>${SITE}</ADAR_Records>`, `${SITE}<ADAR_Records/>`]) {
        const answer = await act({ airport: 'airport-second.xml', adar: { text: empty } })

        expect(answer.status).toBe(400)
        expect(answer.body).toEqual({ errors: [{ message }] })
      }
      expect((await routes()).map((each) => each.adarId)).toEqual(before)
      expect(await airportCodes()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD', 'S12'])
      // The second Airport.xml moves KCMH: it was not written, nor was any release.
      const { docs } = await payload.find({
        collection: 'airports',
        where: { code: { equals: 'KCMH' } },
      })
      expect(docs[0]!.latitude).toBe(39.996947)
      expect(await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })).toEqual(releases)
    })
  })

  it('refuses a record that names NATNONE', async () => {
    const answer = await upload({
      adar: { text: anyAircraft.text.replace('NATALL', 'NATNONE') },
    })

    expect(answer.status).toBe(400)
    expect(answer.body).toEqual({
      errors: [{ message: "Record TSTX names NATNONE, which the CMS can't store as a class." }],
    })
  })

  describe('a silent record and the rest of what a record holds', () => {
    const shown = '<RouteString>..ZZXXX.</RouteString>'
    const silent = `<ClearanceSupportAlphas>INVENTED TEXT</ClearanceSupportAlphas>
      <SilentRouteString>..zzqqq..ZZRRR.</SilentRouteString>`
    const band = (lower: string, upper: string, altitude: string, fix = '') =>
      `<SubstituteCoordinationData>
        <LowerAltitude>${lower}</LowerAltitude><UpperAltitude>${upper}</UpperAltitude>
        <TransmittedAltitude>${altitude}</TransmittedAltitude>${fix}
      </SubstituteCoordinationData>`
    const content = `<DepartureContentCriteria>
        <ContentCriteria>..zzsss..</ContentCriteria><ContentCriteria>..ZZTTT.ZZUU7..</ContentCriteria>
      </DepartureContentCriteria>
      <DestinationContentCriteria><ContentCriteria>..ZZVVV.</ContentCriteria></DestinationContentCriteria>`
    const bands =
      band('0', '175', '135', '<TransmittedAltitudeFix>ZZWWW</TransmittedAltitudeFix>') +
      band('176', '999', '285')
    /** An ADAR file of one record, TSTX, with these alphas and these elements at its end. */
    const fileOf = (alphas: string, rest = '') => ({
      text: anyAircraft.text
        .replace(shown, alphas)
        .replace('</ADARRecord>', `${rest}</ADARRecord>`),
    })
    const full = fileOf(silent, content + bands)

    it('stores each, and says the route is unchanged when it comes again', async () => {
      const answer = await upload({ adar: full })

      expect(answer.status).toBe(200)
      expect(adarOf(answer).notes).toBeUndefined()
      const route = await routeNamed('TSTX')
      expect(route).toMatchObject({
        routeString: null,
        silentRouteString: '..ZZQQQ..ZZRRR.',
        clearanceText: 'INVENTED TEXT',
        departureContentCriteria: ['..ZZSSS..', '..ZZTTT.ZZUU7..'],
        destinationContentCriteria: ['..ZZVVV.'],
        transmittedAltitudes: [
          {
            lowerAltitude: 0,
            upperAltitude: 175,
            transmittedAltitude: 135,
            transmittedAltitudeFix: 'ZZWWW',
          },
          {
            lowerAltitude: 176,
            upperAltitude: 999,
            transmittedAltitude: 285,
            transmittedAltitudeFix: null,
          },
        ],
      })
      expect(adarOf(await upload({ adar: full })).records).toMatchObject({
        changed: [],
        unchanged: ['TSTX'],
      })
    })

    it.each([
      ['silent route string', 'ZZRRR', 'ZZRR2'],
      ['clearance text', 'INVENTED TEXT', 'OTHER TEXT'],
      ['departure content criteria', 'ZZTTT', 'ZZTT2'],
      ['destination content criteria', 'ZZVVV', 'ZZVV2'],
      ['transmitted altitude', '>285<', '>290<'],
      ['transmitted altitude’s fix', 'ZZWWW', 'ZZWW2'],
    ])('says a route changed when its %s does', async (_, from, to) => {
      await upload({ adar: full })

      const answer = await upload({ adar: { text: full.text.replace(from, to) } })

      expect(adarOf(answer).records.changed).toEqual(['TSTX'])
    })

    it('takes a record from silent to not, and empties what it no longer has', async () => {
      await upload({ adar: full })
      const { id } = await routeNamed('TSTX')
      await payload.update({ collection: 'adars', id, data: { order: 9 } })

      const answer = await upload({ adar: anyAircraft })

      // An edited silent route is named by its silent route string.
      expect(adarOf(answer).records).toMatchObject({
        changed: ['TSTX'],
        editedByHand: ['TSTX: ..ZZQQQ..ZZRRR.'],
      })
      const route = await routeNamed('TSTX')
      expect(route).toMatchObject({
        routeString: '..ZZXXX.',
        silentRouteString: null,
        clearanceText: null,
      })
      expect(route.departureContentCriteria ?? []).toEqual([])
      expect(route.destinationContentCriteria ?? []).toEqual([])
      expect(route.transmittedAltitudes ?? []).toEqual([])
    })

    it.each([
      [
        'no route string of either kind',
        fileOf(''),
        'Record TSTX has neither a route string nor a silent route string.',
      ],
      [
        'both route strings',
        fileOf(shown + silent),
        'Record TSTX has both a route string and a silent route string.',
      ],
      ...[
        ['a transmitted altitude that is not a number', band('0', '999', 'high')],
        ['a transmitted altitude out of range', band('0', '999', '1000')],
        ['a transmitted altitude with no altitudes it applies at', band('', '', '285')],
      ].map(([name, rest]): [string, { text: string }, string] => [
        name!,
        fileOf(shown, rest),
        "Record TSTX has a transmitted altitude, or altitudes it applies at, that can't be read.",
      ]),
    ])('refuses %s', async (_, adar, message) => {
      const answer = await upload({ adar })

      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ errors: [{ message }] })
      expect(await routes()).toEqual([])
    })
  })

  describe('what the records name', () => {
    const classFile = (...classes: [facility: string, code: string][]) => ({
      text: `<ACCriteria_Records>${classes
        .map(
          ([facility, code]) => `<AircraftClassCriteria>
            <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
            <OwningFacility>${facility}</OwningFacility>
            <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
          </AircraftClassCriteria>`,
        )
        .join('')}</ACCriteria_Records>`,
    })
    const criteriaFile = (...criteria: [facility: string, id: string][]) => ({
      text: `<IERRCriteria_Records>${criteria
        .map(
          ([facility, id]) => `<IERRCriteriaRec>
            <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>${facility}</OwningFacility>
            <GroupID>Q1</GroupID><GroupFacility>ZID</GroupFacility>
          </IERRCriteriaRec>`,
        )
        .join('')}
        <IERRGroups><GroupID>Q1</GroupID><OwningFacility>ZID</OwningFacility></IERRGroups>
      </IERRCriteria_Records>`,
    })
    /** An ADAR file of one record, TSTX, naming these. */
    const routeFile = ({
      classes = [],
      criteria = [],
    }: {
      classes?: [facility: string, code: string, excluded?: boolean][]
      criteria?: [facility: string, id: string][]
    }) => ({
      text: anyAircraft.text.replace(
        '</ADARRecord>',
        `${classes
          .map(
            ([facility, code, excluded = false]) => `<ADARACClassCriteriaList>
              <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
              <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
              <IsExcluded>${excluded}</IsExcluded>
            </ADARACClassCriteriaList>`,
          )
          .join('')}${criteria
          .map(
            ([facility, id]) => `<ADARIERRCriteria>
              <IERRCriteriaID>${id}</IERRCriteriaID><IERRFacility>${facility}</IERRFacility>
              <RoutePriority>1</RoutePriority>
            </ADARIERRCriteria>`,
          )
          .join('')}</ADARRecord>`,
      ),
    })

    /** What the one route holds, each by its facility and id. */
    async function named() {
      const route = await routeNamed('TSTX')
      const classNames = (list: unknown) =>
        ((list ?? []) as { facility?: string | null; code: string }[]).map(
          ({ facility, code }) => `${facility ?? '-'} ${code}`,
        )
      return {
        classes: classNames(route.aircraftClasses),
        excluded: classNames(route.excludedAircraftClasses),
        criteria: (route.navRequirements ?? []).map(
          ({ criteria }) => (criteria as { title: string }).title,
        ),
      }
    }
    async function rows() {
      const as = { pagination: false, depth: 0 } as const
      const classes = await payload.find({ collection: 'aircraft-classes', sort: 'code', ...as })
      const criteria = await payload.find({ collection: 'nav-criteria', sort: 'title', ...as })
      return {
        classes: classes.docs.map(({ id, facility, code, types, defined }) => ({
          id,
          name: `${facility ?? '-'} ${code}`,
          types: types ?? [],
          defined,
        })),
        criteria: criteria.docs.map(({ id, title, group, defined }) => ({
          id,
          name: title,
          group: group ?? null,
          defined,
        })),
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
        ierrcriteria: criteriaFile(
          ['ZXX', 'Q-ONE'],
          ['ZYY', 'Q-ONE'],
          ['ZYY', 'Q-TWO'],
          ['ZYY', 'Q-THREE'],
          ['ZID', 'Q-FOUR'],
          ['ZID', 'Q-ONE'],
        ),
        adar: routeFile({
          classes: [
            ['ZYY', 'QSHARED'],
            ['ZID', 'QOTHER', true],
          ],
          criteria: [
            ['ZYY', 'Q-ONE'],
            ['ZYY', 'Q-TWO'],
            ['ZYY', 'Q-THREE'],
            ['ZID', 'Q-FOUR'],
          ],
        }),
      })

      expect(answer.status).toBe(200)
      expect(adarOf(answer).notes).toBeUndefined()
      expect(await named()).toEqual({
        classes: ['ZYY QSHARED'],
        excluded: ['ZID QOTHER'],
        criteria: ['ZYY Q-ONE', 'ZYY Q-TWO', 'ZYY Q-THREE', 'ZID Q-FOUR'],
      })
    })

    it('says a route changed when the file excludes a class it didn’t', async () => {
      const without = routeFile({})
      const excluded = routeFile({ classes: [['ZID', 'QCLASS', true]] })
      await upload({ accriteria: classFile(['ZID', 'QCLASS']), adar: without })

      expect(adarOf(await upload({ adar: without })).records).toMatchObject({
        changed: [],
        unchanged: ['TSTX'],
      })
      expect(adarOf(await upload({ adar: excluded })).records.changed).toEqual(['TSTX'])
      expect(adarOf(await upload({ adar: excluded })).records.unchanged).toEqual(['TSTX'])
      expect(await named()).toMatchObject({ classes: [], excluded: ['ZID QCLASS'] })
    })

    it('makes one no file defines with its facility and id alone, and warns, until a file does', async () => {
      const adar = routeFile({
        classes: [
          ['ZYY', 'QNOWHERE'],
          ['ZID', 'QNEITHER', true],
        ],
        criteria: [['ZYY', 'Q-NOWHERE']],
      })
      const notes = [
        'Record TSTX names class ZYY QNOWHERE, which no uploaded ACCriteria.xml defines.',
        'Record TSTX names class ZID QNEITHER, which no uploaded ACCriteria.xml defines.',
        'Record TSTX names criteria ZYY Q-NOWHERE, which no uploaded IERRCriteria.xml defines.',
      ]

      const checked = await check({ adar })
      expect(checked.status).toBe(200)
      expect(adarOf(checked).notes).toEqual(notes)
      expect(await rows()).toEqual({ classes: [], criteria: [] })

      const uploaded = await upload({ adar })
      expect(uploaded.status).toBe(200)
      expect(adarOf(uploaded).notes).toEqual(notes)
      const made = await rows()
      const id = expect.any(String)
      expect(made).toEqual({
        classes: [
          { id, name: 'ZID QNEITHER', types: [], defined: false },
          { id, name: 'ZYY QNOWHERE', types: [], defined: false },
        ],
        criteria: [{ id, name: 'ZYY Q-NOWHERE', group: null, defined: false }],
      })
      // Uploaded again it is the same route, and still warns.
      const again = adarOf(await upload({ adar }))
      expect(again.records.unchanged).toEqual(['TSTX'])
      expect(again.notes).toEqual(notes)
      expect(await rows()).toEqual(made)

      // The national files fill the same rows, which the route still points at.
      await upload({
        accriteria: classFile(['ZYY', 'QNOWHERE'], ['ZID', 'QNEITHER']),
        ierrcriteria: criteriaFile(['ZYY', 'Q-NOWHERE']),
      })
      expect(await rows()).toEqual({
        classes: made.classes.map((each) => ({ ...each, types: ['B738'], defined: true })),
        criteria: made.criteria.map((each) => ({ ...each, group: 'Q1', defined: true })),
      })
      expect(await named()).toEqual({
        classes: ['ZYY QNOWHERE'],
        excluded: ['ZID QNEITHER'],
        criteria: ['ZYY Q-NOWHERE'],
      })
      expect(adarOf(await upload({ adar })).notes).toBeUndefined()
    })

    it('warns alike in a check and an upload for a criteria the IERRCriteria.xml sent with it drops', async () => {
      const adar = routeFile({ criteria: [['ZID', 'Q-DROPPED']] })
      await upload({ ierrcriteria: criteriaFile(['ZID', 'Q-DROPPED'], ['ZID', 'Q-KEPT']) })
      const sent = { ierrcriteria: criteriaFile(['ZID', 'Q-KEPT']), adar }
      const expected = {
        ierrcriteria: { records: { changed: ['ZID Q-DROPPED'], removed: [] } },
        adar: {
          notes: [
            'Record TSTX names criteria ZID Q-DROPPED, which no uploaded IERRCriteria.xml defines.',
          ],
        },
      }

      for (const act of [check, upload]) {
        const { files } = (await act(sent)).body as AdaptationReport
        expect(files).toMatchObject(expected)
        // The route's own report says it, once.
        expect(files.ierrcriteria!.notes).toBeUndefined()
      }
      expect((await rows()).criteria).toMatchObject([
        { name: 'ZID Q-DROPPED', group: 'Q1', defined: false },
        { name: 'ZID Q-KEPT', defined: true },
      ])
    })

    it('points at a class stored before classes had a facility by its code', async () => {
      const { id } = await payload.create({
        collection: 'aircraft-classes',
        data: { code: 'QOLD', types: ['B738'] },
      })
      // Below the collection's rules, which let no save clear it.
      await payload.db.updateOne({
        collection: 'aircraft-classes',
        id,
        data: { facility: null },
        req: {},
      })

      const answer = await upload({ adar: routeFile({ classes: [['ZYY', 'QOLD']] }) })

      expect(adarOf(answer).notes).toBeUndefined()
      expect((await rows()).classes).toMatchObject([{ id, name: '- QOLD' }])
      expect((await named()).classes).toEqual(['- QOLD'])
    })
  })

  describe('a record naming another facility’s class', () => {
    const carriers = { accriteria: 'accriteria-carriers.xml', adar: 'adar-carriers.xml' }
    const classes = async () =>
      (await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })).docs.map(
        ({ code, types, carriers }) => ({ code, types: types ?? [], carriers: carriers ?? [] }),
      )
    /** An ADAR file of one record, TSTF, for this class of ZXX. */
    const naming = (code: string) => ({
      text: anyAircraft.text
        .replace('TSTX', 'TSTF')
        .replace(
          'NATALL</AircraftClassCriteriaID>',
          `${code}</AircraftClassCriteriaID><AircraftClassCriteriaFac>ZXX</AircraftClassCriteriaFac>`,
        ),
    })

    it('points the route at a class that is a list of carriers when the two files come together', async () => {
      const checked = await check(carriers)

      expect(checked.status).toBe(200)
      expect((checked.body as AdaptationReport).files.accriteria!.records).toMatchObject({
        added: ['NAT NATJ', 'ZXX XXLINES', 'ZXX XXPROPS', 'ZXX XXMIXED', 'ZXX XXENGINE'],
        skipped: 0,
      })
      expect(await classes()).toEqual([])

      const uploaded = await upload(carriers)

      expect(uploaded.status).toBe(200)
      expect(await classes()).toEqual([
        { code: 'NATJ', types: ['A320', 'B738'], carriers: [] },
        { code: 'XXENGINE', types: [], carriers: [] },
        { code: 'XXLINES', types: [], carriers: ['QQA', 'QQB'] },
        { code: 'XXMIXED', types: ['B738'], carriers: ['QQA'] },
        { code: 'XXPROPS', types: ['C172'], carriers: [] },
      ])
      expect(codesOf((await routeNamed('TSTE')).aircraftClasses)).toEqual(['NATJ', 'XXLINES'])
    })

    it('replaces the lists of a class added by hand for that facility, and keeps its label', async () => {
      await payload.create({
        collection: 'aircraft-classes',
        data: {
          facility: 'ZXX',
          code: 'XXLINES',
          label: 'Airlines',
          types: ['B738'],
          carriers: ['QQZ'],
        },
        user: editor,
        overrideAccess: false,
      })
      const answer = await upload({ accriteria: 'accriteria-carriers.xml' })

      expect((answer.body as AdaptationReport).files.accriteria!.records).toMatchObject({
        added: ['NAT NATJ', 'ZXX XXPROPS', 'ZXX XXMIXED', 'ZXX XXENGINE'],
        changed: ['ZXX XXLINES'],
      })
      const { docs } = await payload.find({
        collection: 'aircraft-classes',
        where: { code: { equals: 'XXLINES' } },
      })
      expect(docs).toHaveLength(1)
      expect(docs[0]).toMatchObject({ label: 'Airlines', types: [], carriers: ['QQA', 'QQB'] })
    })

    it('points the route at a class of another facility that is a list of types', async () => {
      await upload({ accriteria: 'accriteria-carriers.xml', adar: naming('XXPROPS') })
      expect(codesOf((await routeNamed('TSTF')).aircraftClasses)).toEqual(['XXPROPS'])
    })

    it.each(['XXMIXED', 'XXENGINE'])(
      'points the route at %s, whose filters are not one list',
      async (code) => {
        const answer = await upload({
          accriteria: 'accriteria-carriers.xml',
          adar: naming(code),
        })

        expect(answer.status).toBe(200)
        expect(adarOf(answer).notes).toBeUndefined()
        expect(codesOf((await routeNamed('TSTF')).aircraftClasses)).toEqual([code])
      },
    )
  })

  it('is for a routing editor only', async () => {
    const refused = await upload(everything, noRole)

    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
    expect(await routes()).toEqual([])
  })
})
