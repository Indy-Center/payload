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

async function account(email: string, roles: User['roles'] = []): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles },
  })
}

beforeEach(async () => {
  // These tests are not about the OurAirports lookup: its list has no airports in it.
  stubList(listOf([]))
  await removeUploads(payload)
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'])
  noRole = await account('nobody@example.com')
})

/** What is sent: a fixture's file name, or the text of a file made on the spot. */
type Sent = { airport?: string; accriteria?: string; adar?: string | { text: string } }

async function form({ airport, accriteria, adar }: Sent): Promise<FormData> {
  const data = new FormData()
  const add = async (name: string, what: string | { text: string } | undefined) => {
    if (what === undefined) return
    const text =
      typeof what === 'string' ? await readFile(path.join(fixtures, what), 'utf8') : what.text
    data.append(name, new File([text], name, { type: 'text/xml' }))
  }
  await add('Airport.xml', airport)
  await add('ACCriteria.xml', accriteria)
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

/** An ADAR file of one record sent to every class, such as an upload with no classes needs. */
const anyAircraft = {
  text: `<ADAR_Records>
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
    expect(first.navRequirements).toMatchObject([{ criteria: 'rnav-departure', priority: 1 }])

    const second = await routeNamed('TSTB')
    // NATALL names no class.
    expect(second.aircraftClasses).toEqual([])
    expect(second).toMatchObject({ faaComment: '', autoRouteLimit: null, order: 6 })
    expect(second.navRequirements).toMatchObject([{ criteria: 'point-to-point', priority: 2 }])
    expect(codesOf((await routeNamed('TSTC')).aircraftClasses)).toEqual(['NATJ', 'NATK'])

    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.adar).toMatchObject({
      releaseVersion: 't301a301',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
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
    expect(changed.navRequirements).toMatchObject([{ criteria: 'rnav-arrival', priority: 3 }])
    expect((await routeNamed('TSTD')).editedSinceUpload).toBe(false)
    // The manual route, and every airport and class, are left.
    expect(await payload.findByID({ collection: 'adars', id: manual.id })).toMatchObject({
      routeString: '..MANUAL.',
      source: 'manual',
    })
    expect(await airportCodes()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND', 'KORD', 'S12', 'XYZ'])
    expect((await payload.find({ collection: 'aircraft-classes', depth: 0 })).docs).toHaveLength(3)
    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.adar).toMatchObject({ releaseVersion: 't302a302' })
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
      "Record BADCLASS names aircraft class NATZ, which the CMS doesn't have and that ACCriteria.xml doesn't define.",
      "Record EXCLUDED excludes aircraft class NATJ. Excluded classes aren't supported yet.",
      "Record BADIERR has IERR criteria SOMETHING-ELSE, which isn't one of RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT.",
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
      for (const release of [global.airport, global.accriteria, global.adar]) {
        expect(release?.uploadedAt ?? null).toBeNull()
      }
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

      for (const empty of ['<ADAR_Records></ADAR_Records>', '<ADAR_Records/>']) {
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

  it('is refused alone for classes the CMS does not have, unless every record is NATALL', async () => {
    const refused = await upload({ adar: 'adar-first.xml' })

    expect(refused.status).toBe(400)
    const { errors } = refused.body as { errors: { message: string }[] }
    expect(errors.map((each) => each.message)).toEqual([
      "Record TSTA names aircraft class NATJ, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADAR.xml.",
      "Record TSTC names aircraft class NATJ, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADAR.xml.",
      "Record TSTC names aircraft class NATK, which the CMS doesn't have. Upload ACCriteria.xml in the same upload as ADAR.xml.",
    ])
    expect(await routes()).toEqual([])

    const accepted = await upload({ adar: anyAircraft })
    expect(accepted.status).toBe(200)
    expect(await routes()).toHaveLength(1)
  })

  describe('a record naming another facility’s class', () => {
    const carriers = { accriteria: 'accriteria-carriers.xml', adar: 'adar-carriers.xml' }
    const classes = async () =>
      (await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })).docs.map(
        ({ code, types, carriers }) => ({ code, types: types ?? [], carriers: carriers ?? [] }),
      )
    /** An ADAR file of one record, TSTF, for this class. */
    const naming = (code: string) => ({
      text: anyAircraft.text.replace('TSTX', 'TSTF').replace('NATALL', code),
    })

    it('keeps a class that is a list of carriers when the two files come together', async () => {
      const checked = await check(carriers)

      expect(checked.status).toBe(200)
      expect((checked.body as AdaptationReport).files.accriteria!.records).toMatchObject({
        added: ['NATJ', 'XXLINES'],
        skipped: 3,
      })
      expect(await classes()).toEqual([])

      const uploaded = await upload(carriers)

      expect(uploaded.status).toBe(200)
      expect(await classes()).toEqual([
        { code: 'NATJ', types: ['A320', 'B738'], carriers: [] },
        { code: 'XXLINES', types: [], carriers: ['QQA', 'QQB'] },
      ])
      expect(codesOf((await routeNamed('TSTE')).aircraftClasses)).toEqual(['NATJ', 'XXLINES'])
    })

    it('skips that class when ACCriteria.xml comes alone, until the CMS has it', async () => {
      const alone = await upload({ accriteria: 'accriteria-carriers.xml' })
      expect((alone.body as AdaptationReport).files.accriteria!.records).toMatchObject({
        added: ['NATJ'],
        skipped: 4,
      })

      // Added by hand with other contents: the file's list replaces them.
      await payload.create({
        collection: 'aircraft-classes',
        data: { code: 'XXLINES', label: 'Airlines', types: ['B738'], carriers: ['QQZ'] },
        user: editor,
        overrideAccess: false,
      })
      const again = await upload({ accriteria: 'accriteria-carriers.xml' })

      expect((again.body as AdaptationReport).files.accriteria!.records).toMatchObject({
        changed: ['XXLINES'],
        unchanged: ['NATJ'],
        skipped: 3,
      })
      const { docs } = await payload.find({
        collection: 'aircraft-classes',
        where: { code: { equals: 'XXLINES' } },
      })
      expect(docs[0]).toMatchObject({ label: 'Airlines', types: [], carriers: ['QQA', 'QQB'] })
    })

    it('keeps a class of another facility that is a list of types', async () => {
      await upload({ accriteria: 'accriteria-carriers.xml', adar: naming('XXPROPS') })
      expect(await classes()).toEqual([
        { code: 'NATJ', types: ['A320', 'B738'], carriers: [] },
        { code: 'XXPROPS', types: ['C172'], carriers: [] },
      ])
    })

    it.each([
      ['a check', check],
      ['an upload', upload],
    ])('refuses, in %s, a class that is not one list, and one no file defines', async (_, act) => {
      for (const [code, message] of [
        [
          'XXMIXED',
          "Record TSTF names aircraft class XXMIXED, which isn't a list of aircraft types or a list of carriers. Classes like that aren't supported yet.",
        ],
        [
          'XXENGINE',
          "Record TSTF names aircraft class XXENGINE, which isn't a list of aircraft types or a list of carriers. Classes like that aren't supported yet.",
        ],
        [
          'XXNOWHERE',
          "Record TSTF names aircraft class XXNOWHERE, which the CMS doesn't have and that ACCriteria.xml doesn't define.",
        ],
      ]) {
        const answer = await act({ accriteria: 'accriteria-carriers.xml', adar: naming(code) })

        expect(answer.status).toBe(400)
        expect(answer.body).toEqual({ errors: [{ message }] })
      }
      expect(await classes()).toEqual([])
      expect(await routes()).toEqual([])
    })

    it('accepts a class the CMS already has as it is stored, whatever the file makes of it', async () => {
      await payload.create({
        collection: 'aircraft-classes',
        data: { code: 'XXMIXED', types: ['E170'] },
        user: editor,
        overrideAccess: false,
      })

      const answer = await upload({
        accriteria: 'accriteria-carriers.xml',
        adar: naming('XXMIXED'),
      })

      expect(answer.status).toBe(200)
      expect(await classes()).toEqual([
        { code: 'NATJ', types: ['A320', 'B738'], carriers: [] },
        { code: 'XXMIXED', types: ['E170'], carriers: [] },
      ])
      expect(codesOf((await routeNamed('TSTF')).aircraftClasses)).toEqual(['XXMIXED'])
    })
  })

  it('is for a routing editor only', async () => {
    const refused = await upload(everything, noRole)

    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({ errors: [{ message: NOT_ALLOWED_MESSAGE }] })
    expect(await routes()).toEqual([])
  })
})
