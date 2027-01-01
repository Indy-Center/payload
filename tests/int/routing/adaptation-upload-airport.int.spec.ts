import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { parseCoordinate } from '@/routing/adaptation/airport'
import { REQUEST_LIMIT_BYTES, sizeRefusal, UPLOAD_LIMIT_BYTES } from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { removeUploads, svg, upload as uploadMedia } from '../partners/helpers'
import { listOf, stubList } from './ourairports'

/** Airport.xml through the adaptation upload's two endpoints, with made-up files. */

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

type Sent = { airport?: string | Blob; accriteria?: string }

async function form({ airport, accriteria }: Sent): Promise<FormData> {
  const data = new FormData()
  if (airport !== undefined) {
    const body =
      typeof airport === 'string' ? await readFile(path.join(fixtures, airport), 'utf8') : airport
    data.append('Airport.xml', new File([body], 'Airport.xml', { type: 'text/xml' }))
  }
  if (accriteria) {
    const text = await readFile(path.join(fixtures, accriteria), 'utf8')
    data.append('ACCriteria.xml', new File([text], 'ACCriteria.xml', { type: 'text/xml' }))
  }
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

async function airports() {
  const { docs } = await payload.find({ collection: 'airports', sort: 'code', depth: 0 })
  return docs
}
const airportNamed = async (code: string) => (await airports()).find((each) => each.code === code)!

describe('reading a coordinate', () => {
  it('turns degrees, minutes, seconds and hundredths into decimal degrees', () => {
    expect(parseCoordinate('39594901N', 'latitude')).toBe(39.996947)
    expect(parseCoordinate('082533177W', 'longitude')).toBe(-82.892158)
    expect(parseCoordinate('33000000S', 'latitude')).toBe(-33)
    expect(parseCoordinate('151000000E', 'longitude')).toBe(151)
    expect(parseCoordinate('nonsense', 'latitude')).toBeNull()
    expect(parseCoordinate(null, 'longitude')).toBeNull()
  })
})

describe('uploading Airport.xml', () => {
  it('creates every airport of the file, whatever its center, with decimal coordinates', async () => {
    const checked = await check({ airport: 'airport-first.xml' })

    expect(checked.status).toBe(200)
    expect(checked.body).toEqual({
      dryRun: true,
      files: {
        airport: {
          release: { version: 't201a201', date: '2027-01-15' },
          records: { added: 6, changed: [], unchanged: 0, editedByHand: [], skipped: 0 },
        },
      },
    })
    expect(await airports()).toEqual([])

    const uploaded = await upload({ airport: 'airport-first.xml' })

    expect(uploaded.status).toBe(200)
    expect(uploaded.body).toEqual({
      ...checked.body,
      dryRun: false,
      details: { fetched: true, filled: 0, missingName: 6, skipped: [] },
    })
    expect((await airports()).map((each) => each.code)).toEqual([
      'I69',
      'KCMH',
      'KDAY',
      'KIND',
      'KORD',
      'S12',
    ])
    expect(await airportNamed('KORD')).toMatchObject({ icao: 'KORD', artcc: 'ZAU' })
    expect(await airportNamed('KCMH')).toMatchObject({
      icao: 'KCMH',
      faa: null,
      latitude: 39.996947,
      longitude: -82.892158,
      artcc: 'ZID',
      editedSinceUpload: false,
    })
    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.airport).toMatchObject({
      releaseVersion: 't201a201',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
  })

  it('puts an ICAO record in icao and any other in faa', async () => {
    await upload({ airport: 'airport-first.xml' })

    expect(await airportNamed('I69')).toMatchObject({ icao: null, faa: 'I69' })
    expect(await airportNamed('KIND')).toMatchObject({ icao: 'KIND', faa: null })
  })

  it('updates an airport that is already here, such as one a route uses, and keeps its name', async () => {
    const kday = await payload.create({
      collection: 'airports',
      data: { icao: 'KDAY', name: 'Dayton' },
    })
    const route = await payload.create({
      collection: 'adars',
      data: {
        source: 'manual',
        artcc: 'ZID',
        routeString: '..ZZAAA.',
        lowerAltitude: 0,
        upperAltitude: 99900,
        departures: [kday.id],
        arrivals: [kday.id],
        order: 1,
      },
    })

    const uploaded = await upload({ airport: 'airport-first.xml' })

    expect(uploaded.body).toMatchObject({
      files: { airport: { records: { added: 5, changed: ['KDAY'], skipped: 0 } } },
    })
    expect(await airportNamed('KDAY')).toMatchObject({
      id: kday.id,
      name: 'Dayton',
      artcc: 'ZOB',
      latitude: 39.9,
    })
    expect(await payload.findByID({ collection: 'adars', id: route.id, depth: 0 })).toMatchObject({
      departures: [kday.id],
      arrivals: [kday.id],
    })
  })

  it('moves coordinates in a second upload and keeps the name, IATA and logo', async () => {
    await upload({ airport: 'airport-first.xml' })
    const id = (await airportNamed('KCMH')).id
    const logo = await uploadMedia(payload, svg())
    await payload.update({
      collection: 'airports',
      id,
      data: { name: 'Columbus', iata: 'CMH', logo: logo.id },
      context: { adaptationUpload: true },
    })

    const checked = await check({ airport: 'airport-second.xml' })
    expect(checked.body).toMatchObject({
      files: { airport: { records: { added: 0, changed: ['KCMH'], unchanged: 1, skipped: 0 } } },
    })
    await upload({ airport: 'airport-second.xml' })

    const after = await airportNamed('KCMH')
    expect(after).toMatchObject({
      latitude: 39.997222,
      name: 'Columbus',
      iata: 'CMH',
      editedSinceUpload: false,
    })
    expect(after.logo).toBe(logo.id)
    // KIND and the other centers' airports are not in the second file and stay.
    expect((await airports()).map((each) => each.code)).toEqual([
      'I69',
      'KCMH',
      'KDAY',
      'KIND',
      'KORD',
      'S12',
    ])
  })

  it('lists a hand-edited airport among those it overwrites, and clears the mark', async () => {
    await upload({ airport: 'airport-first.xml' })
    const id = (await airportNamed('KCMH')).id
    await payload.update({ collection: 'airports', id, data: { latitude: 10 } })
    expect((await airportNamed('KCMH')).editedSinceUpload).toBe(true)

    const checked = await check({ airport: 'airport-second.xml' })
    expect(checked.body).toMatchObject({
      files: { airport: { records: { changed: ['KCMH'], editedByHand: ['KCMH'] } } },
    })
    await upload({ airport: 'airport-second.xml' })

    expect(await airportNamed('KCMH')).toMatchObject({
      latitude: 39.997222,
      editedSinceUpload: false,
    })
  })

  it('processes airports before aircraft classes when both come together', async () => {
    const uploaded = await upload({
      airport: 'airport-first.xml',
      accriteria: 'accriteria-first.xml',
    })

    expect(Object.keys((uploaded.body as { files: object }).files)).toEqual([
      'airport',
      'accriteria',
    ])
    expect((await airports()).length).toBe(6)
  })

  it('refuses a file with another root element, writing nothing', async () => {
    // Airport records that would be written, under another root.
    const airportFile = await readFile(path.join(fixtures, 'airport-first.xml'), 'utf8')
    const renamed = airportFile.replaceAll('Airport_Records', 'ACCriteria_Records')

    const wrong = await upload({ airport: new Blob([renamed]) })

    expect(wrong.status).toBe(400)
    expect(wrong.body).toEqual({
      errors: [
        { message: "That isn't an Airport file: its root element is <ACCriteria_Records>." },
      ],
    })
    expect(await airports()).toEqual([])
    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.airport?.uploadedAt ?? null).toBeNull()
  })

  it('refuses an upload larger than 100 MB', async () => {
    expect(UPLOAD_LIMIT_BYTES).toBe(104_857_600)
    const big = new Blob([new Uint8Array(UPLOAD_LIMIT_BYTES + 1)])

    const refused = await upload({ airport: big })

    expect(refused.status).toBe(413)
    expect(refused.body).toEqual({ errors: [{ message: 'That upload is larger than 100 MB.' }] })
  })

  it('holds the files of one upload to 250 MB together, each to 100 MB', () => {
    const mb = 1024 * 1024
    expect(REQUEST_LIMIT_BYTES).toBe(250 * mb)
    // March's nine files: about 113 MB, the largest 61 MB.
    expect(sizeRefusal([61 * mb, 24 * mb, 12 * mb, 9 * mb, 5 * mb, 2 * mb])).toBeNull()
    expect(sizeRefusal([100 * mb, 100 * mb, 50 * mb])).toBeNull()
    expect(sizeRefusal([100 * mb, 100 * mb, 50 * mb, 1])).toBe(
      'Those files are larger than 250 MB together.',
    )
    expect(sizeRefusal([100 * mb + 1])).toBe('That upload is larger than 100 MB.')
  })

  it('refuses a user with no role', async () => {
    const refused = await upload({ airport: 'airport-first.xml' }, noRole)

    expect(refused.status).toBe(403)
    expect(refused.body).toEqual({
      errors: [{ message: 'Only a routing editor may upload adaptation data.' }],
    })
    expect(await airports()).toEqual([])
  })
})
