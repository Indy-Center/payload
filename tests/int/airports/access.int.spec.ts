import { createLocalReq, docAccessOperation, Forbidden, NotFound, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { paragraph, state, text } from '../courseware/lexical'
import { image, invalid, removeUploads, upload } from '../partners/helpers'

/**
 * Who may do what with airports, field by field (payload decision 0007). A field someone may not
 * write is ignored, not refused: the save goes through and the field keeps what it held. Someone
 * who may write no field of an airport is refused the save.
 */

let payload: Payload
let routing: User
/** A routing editor of a made-up center, and one who is an airports editor too. */
let zyy: User
let zyyAirports: User
let airportsEditor: User
let admin: User
let named: User
let noRole: User

const CID = '9000001'

/** What an airport holds before anyone in these tests saves it. */
const ROUTING = {
  icao: 'KXXA',
  faa: 'XXA',
  iata: 'XXA',
  name: 'Example Field',
  state: 'IN',
  latitude: 39.5,
  longitude: -86.25,
  artcc: 'ZXA',
}
const NEW_ROUTING = {
  icao: 'KXXB',
  faa: 'XXB',
  iata: 'XXB',
  name: 'Renamed Field',
  state: 'OH',
  latitude: 40.5,
  longitude: -85.25,
  artcc: 'ZXB',
}

/** A new value for every pilot field, the FAA's two apart. */
let pilotFields: Record<string, unknown>
let logo: string

const NO_PILOT_FIELDS = {
  city: null,
  description: null,
  history: null,
  images: [],
  parking: [],
  scenery: [],
}

async function account(email: string, data: Partial<User> = {}): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', ...data },
  })
}

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  routing = await account('routing@example.com', { roles: ['routing:editor'], artccs: ['ZID'] })
  zyy = await account('zyy@example.com', { roles: ['routing:editor'], artccs: ['ZYY'] })
  zyyAirports = await account('zyy-airports@example.com', {
    roles: ['routing:editor', 'airports:editor'],
    artccs: ['ZYY'],
  })
  airportsEditor = await account('airports@example.com', { roles: ['airports:editor'] })
  admin = await account('admin@example.com', { roles: ['cms:admin'] })
  named = await account('named@example.com', { cid: CID })
  noRole = await account('nobody@example.com', { cid: '9000002' })

  logo = (await upload(payload, await image(40, 30))).id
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
  pilotFields = {
    city: 'Exampleton',
    description: 'A made-up airport.',
    history: state([paragraph([text('Made-up history.')])]),
    images: [{ image: logo, caption: 'A made-up view' }],
    parking: [{ name: 'Example Ramp', for: ['cargo'] }],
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
  }
})

afterEach(async () => {
  // An image row needs its picture, so the airports go first.
  await payload.delete({ collection: 'airports', where: { id: { exists: true } } })
  await removeUploads(payload)
})

const as = (user?: User) => ({ user, overrideAccess: false })

/** An airport as it stands before the test, stored past access. */
const stored = (data: Record<string, unknown> = {}): Promise<Airport> =>
  payload.create({
    collection: 'airports',
    data: { ...ROUTING, editors: [CID], ...data } as never,
    depth: 0,
  })

const save = (id: string, data: Record<string, unknown>, user?: User): Promise<Airport> =>
  payload.update({ collection: 'airports', id, data: data as never, depth: 0, ...as(user) })

const holds = async (id: string) => payload.findByID({ collection: 'airports', id, depth: 0 })

const list = async (user: User, where = {}) =>
  (await payload.find({ collection: 'airports', where, sort: 'code', ...as(user) })).docs.map(
    (airport) => airport.code,
  )

async function forbidden(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Forbidden) return error.message
    throw error
  }
  throw new Error('Expected the request to be refused')
}
const NOT_ALLOWED = 'You are not allowed to perform this action.'

/** Everything a person could send, whoever they are. */
const everything = () => ({
  ...NEW_ROUTING,
  logo,
  editedSinceUpload: true,
  showToPilots: true,
  editors: [CID, '9000003'],
  facilityKind: 'heliport',
  publicUse: true,
  ...pilotFields,
})

const NOT_FROM_THE_FAA = { facilityKind: null, publicUse: null }

describe('a routing editor', () => {
  it("saves the routing fields, the pilots' ones sent with them ignored", async () => {
    const { id } = await stored()
    await save(id, everything(), routing)
    expect(await holds(id)).toMatchObject({
      ...NEW_ROUTING,
      code: 'KXXB',
      logo,
      editedSinceUpload: true,
      showToPilots: false,
      editors: [CID],
      ...NOT_FROM_THE_FAA,
      ...NO_PILOT_FIELDS,
    })
  })

  it("creates an airport, the pilots' fields sent with it ignored", async () => {
    const { id } = await payload.create({
      collection: 'airports',
      data: { ...everything(), editedSinceUpload: false } as never,
      ...as(routing),
    })
    expect(await holds(id)).toMatchObject({
      ...NEW_ROUTING,
      logo,
      showToPilots: false,
      editors: [],
      ...NOT_FROM_THE_FAA,
      ...NO_PILOT_FIELDS,
    })
  })

  it('keeps what pilots are told when saving the routing fields alone', async () => {
    const { id } = await stored({ ...pilotFields, showToPilots: true })
    await save(id, { name: 'Renamed Field' }, routing)
    expect(await holds(id)).toMatchObject({
      name: 'Renamed Field',
      showToPilots: true,
      editors: [CID],
      ...pilotFields,
    })
  })

  it('also saves the pilot fields of an airport that names them as an editor', async () => {
    const both = await account('both@example.com', {
      roles: ['routing:editor'],
      artccs: ['ZID'],
      cid: '9000004',
    })
    const mine = await stored({ editors: ['9000004'] })
    const other = await stored({ icao: 'KXXC', faa: 'XXC', iata: 'XXC' })
    // Naming oneself in the same save doesn't count.
    const sent = { city: 'Exampleton', state: 'OH', editors: ['9000004'] }
    await save(mine.id, sent, both)
    await save(other.id, sent, both)
    expect(await holds(mine.id)).toMatchObject({ city: 'Exampleton', state: 'OH' })
    expect(await holds(other.id)).toMatchObject({ city: null, state: 'OH', editors: [CID] })
  })
})

describe('an airports editor', () => {
  it('saves the pilot fields, the editors and Show to pilots, the routing ones ignored', async () => {
    const { id } = await stored()
    await save(id, everything(), airportsEditor)
    expect(await holds(id)).toMatchObject({
      ...ROUTING,
      code: 'KXXA',
      logo: null,
      // Pilot information is no edit of what an upload filled in.
      editedSinceUpload: false,
      showToPilots: true,
      editors: [CID, '9000003'],
      ...NOT_FROM_THE_FAA,
      ...pilotFields,
    })
  })

  it("can't show an airport to pilots by sending the FAA identifier it lacks", async () => {
    const { id } = await stored({ faa: null })
    expect(await invalid(save(id, { faa: 'XXA', showToPilots: true }, airportsEditor))).toEqual([
      'An airport needs an FAA identifier to be shown to pilots.',
    ])
  })

  it('reads every airport', async () => {
    await stored()
    await stored({ icao: 'KXXC', faa: 'XXC', iata: 'XXC', editors: [] })
    expect(await list(airportsEditor)).toEqual(['KXXA', 'KXXC'])
  })

  it('is refused creating and deleting one', async () => {
    const { id } = await stored()
    expect(
      await forbidden(
        payload.create({
          collection: 'airports',
          data: { icao: 'KXXC' },
          ...as(airportsEditor),
        }),
      ),
    ).toBe(NOT_ALLOWED)
    expect(
      await forbidden(payload.delete({ collection: 'airports', id, ...as(airportsEditor) })),
    ).toBe(NOT_ALLOWED)
  })
})

describe('the CMS admin', () => {
  it("saves every field but the FAA's two", async () => {
    const { id } = await stored()
    await save(id, everything(), admin)
    expect(await holds(id)).toMatchObject({ ...everything(), ...NOT_FROM_THE_FAA })
  })
})

describe('an editor an airport names', () => {
  it('lists, finds and reads that airport only', async () => {
    const mine = await stored()
    const other = await stored({ icao: 'KXXC', faa: 'XXC', iata: 'XXC', editors: ['9000003'] })
    // A CID that only starts with theirs is someone else's.
    await stored({ icao: 'KXXD', faa: 'XXD', iata: 'XXD', editors: [`${CID}1`] })

    expect(await list(named)).toEqual(['KXXA'])
    // As the list's search box asks.
    const search = (like: string) => ({ or: [{ icao: { like } }, { name: { like } }] })
    expect(await list(named, search('Example'))).toEqual(['KXXA'])
    expect(await list(named, search('KXXC'))).toEqual([])

    const read = (id: string) => payload.findByID({ collection: 'airports', id, ...as(named) })
    expect((await read(mine.id)).code).toBe('KXXA')
    await expect(read(other.id)).rejects.toThrow(NotFound)
  })

  it('saves its pilot fields live, everything else ignored', async () => {
    const { id } = await stored()
    await save(id, everything(), named)
    expect(await holds(id)).toMatchObject({
      ...ROUTING,
      code: 'KXXA',
      logo: null,
      editedSinceUpload: false,
      showToPilots: false,
      editors: [CID],
      ...NOT_FROM_THE_FAA,
      ...pilotFields,
    })
  })

  it("can't take an airport out of Show to pilots or clear its upload mark", async () => {
    const { id } = await stored({ showToPilots: true, editedSinceUpload: true })
    await save(id, { showToPilots: false, editedSinceUpload: false, city: 'Exampleton' }, named)
    expect(await holds(id)).toMatchObject({
      showToPilots: true,
      editedSinceUpload: true,
      city: 'Exampleton',
    })
  })

  it("is refused another airport's update, and creating and deleting any", async () => {
    const mine = await stored()
    const other = await stored({ icao: 'KXXC', faa: 'XXC', iata: 'XXC', editors: [] })
    expect(await forbidden(save(other.id, { city: 'Exampleton', editors: [CID] }, named))).toBe(
      NOT_ALLOWED,
    )
    expect((await holds(other.id)).city).toBeNull()
    expect(
      await forbidden(
        payload.create({ collection: 'airports', data: { icao: 'KXXD' }, ...as(named) }),
      ),
    ).toBe(NOT_ALLOWED)
    expect(
      await forbidden(payload.delete({ collection: 'airports', id: mine.id, ...as(named) })),
    ).toBe(NOT_ALLOWED)
  })
})

describe('anyone else', () => {
  it.each([
    ['an account with a CID no airport lists', () => noRole as User | undefined],
    ['someone signed out', () => undefined],
  ])('refuses %s a read and an update', async (_name, who) => {
    const { id } = await stored()
    const user = who()
    expect(await forbidden(payload.find({ collection: 'airports', ...as(user) }))).toBe(NOT_ALLOWED)
    expect(await forbidden(payload.findByID({ collection: 'airports', id, ...as(user) }))).toBe(
      NOT_ALLOWED,
    )
    expect(await forbidden(save(id, { city: 'Exampleton' }, user))).toBe(NOT_ALLOWED)
  })
})

describe("the airport's form", () => {
  const ROUTING_FIELDS = [...Object.keys(ROUTING), 'logo', 'editedSinceUpload']
  const PILOT_FIELDS = Object.keys(NO_PILOT_FIELDS)
  const AIRPORTS_EDITOR_FIELDS = ['showToPilots', 'editors']

  it.each([
    ['a routing editor', () => routing, ROUTING_FIELDS],
    ["another center's routing editor", () => zyy, []],
    ['an airports editor', () => airportsEditor, [...AIRPORTS_EDITOR_FIELDS, ...PILOT_FIELDS]],
    [
      "an airports editor who is another center's routing editor",
      () => zyyAirports,
      [...AIRPORTS_EDITOR_FIELDS, ...PILOT_FIELDS],
    ],
    ['the CMS admin', () => admin, [...ROUTING_FIELDS, ...AIRPORTS_EDITOR_FIELDS, ...PILOT_FIELDS]],
    ['an editor it names', () => named, PILOT_FIELDS],
  ])('lets %s change only their own fields', async (_name, who, expected) => {
    const { id } = await stored()
    const req = await createLocalReq({ user: { ...who(), collection: 'users' } }, payload)
    const permissions = await docAccessOperation({
      id,
      collection: payload.collections.airports,
      req,
    })
    const all = [...ROUTING_FIELDS, ...AIRPORTS_EDITOR_FIELDS, ...PILOT_FIELDS]
    const fields = permissions.fields as Record<string, true | { update?: true }>
    const mayChange = [...all, 'facilityKind', 'publicUse'].filter(
      (name) => fields[name] === true || (fields[name] as { update?: true })?.update,
    )
    expect(mayChange.sort()).toEqual([...expected].sort())
  })
})
