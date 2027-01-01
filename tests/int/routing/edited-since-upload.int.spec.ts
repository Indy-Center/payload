import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { ADAPTATION_UPLOAD } from '@/routing/edited-since-upload'
import { resetDatabase, testPayload } from '../courseware/helpers'

let payload: Payload
let editor: User
let from: string
let to: string
let jets: string
/** Two navigation criteria. */
let one: string
let two: string

beforeAll(async () => {
  payload = await testPayload()
})

const as = () => ({ user: editor, overrideAccess: false })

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
  from = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
  to = (await payload.create({ collection: 'airports', data: { icao: 'KXBB' } })).id
  jets = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XJET' } })).id
  const criteria = async (eramId: string) =>
    (await payload.create({ collection: 'nav-criteria', data: { facility: 'ZID', eramId } })).id
  one = await criteria('QD-ONE')
  two = await criteria('QD-TWO')
})

/** One of ZID's routes, unless it says otherwise, made the way an upload makes one. */
const createRoute = (data: Record<string, unknown>, context: Record<string, unknown> = {}) =>
  payload.create({ collection: 'adars', data: { artcc: 'ZID', ...data } as never, context })

const adarRoute = (source: 'adar' | 'manual' = 'adar') =>
  createRoute(
    {
      source,
      adarId: source === 'adar' ? 'EXAMPLE-0001' : undefined,
      routeString: '..OWEBO..NUSMM.ANTHM5.',
      departures: [from],
      arrivals: [to],
      order: 10,
      navRequirements: [{ criteria: one, priority: 2 }],
      event: {},
    },
    { [ADAPTATION_UPLOAD]: true },
  )

const edited = async (collection: 'adars' | 'airports' | 'aircraft-classes', id: string) =>
  (await payload.findByID({ collection, id, depth: 0 })).editedSinceUpload

describe('a route edited since an upload', () => {
  it('starts unmarked', async () => {
    expect((await adarRoute()).editedSinceUpload).toBe(false)
  })

  it('is marked by an edit to a field other than the admin comment', async () => {
    const made = await adarRoute()
    await payload.update({ collection: 'adars', id: made.id, data: { order: 3 }, ...as() })
    expect(await edited('adars', made.id)).toBe(true)
  })

  it('is marked by a change to its airports, classes or requirements', async () => {
    for (const data of [
      { arrivals: [to, from] },
      { aircraftClasses: [jets] },
      { excludedAircraftClasses: [jets] },
      { navRequirements: [{ criteria: two, priority: 2 }] },
    ]) {
      const made = await adarRoute()
      await payload.update({ collection: 'adars', id: made.id, data, ...as() })
      expect(await edited('adars', made.id)).toBe(true)
      await payload.delete({ collection: 'adars', id: made.id })
    }
  })

  it('is not marked by an edit to the admin comment alone', async () => {
    const made = await adarRoute()
    await payload.update({
      collection: 'adars',
      id: made.id,
      data: { adminComment: 'Example note' },
      ...as(),
    })
    expect(await edited('adars', made.id)).toBe(false)
  })

  it('is not marked by a change of its center', async () => {
    const made = await adarRoute()
    await payload.update({ collection: 'adars', id: made.id, data: { artcc: 'ZYY' } })
    expect(await payload.findByID({ collection: 'adars', id: made.id })).toMatchObject({
      artcc: 'ZYY',
      editedSinceUpload: false,
    })
  })

  it('is not marked by a save that sends every field back unchanged', async () => {
    const made = await adarRoute()
    const read = await payload.findByID({ collection: 'adars', id: made.id, depth: 0 })
    await payload.update({
      collection: 'adars',
      id: made.id,
      data: { ...read, adminComment: 'Example note' },
      ...as(),
    })
    expect(await edited('adars', made.id)).toBe(false)
  })

  it('is not marked by a save carrying the upload flag', async () => {
    const made = await adarRoute()
    await payload.update({
      collection: 'adars',
      id: made.id,
      data: { order: 3 },
      context: { [ADAPTATION_UPLOAD]: true },
      ...as(),
    })
    expect(await edited('adars', made.id)).toBe(false)
  })

  it('is not marked when it is a manual route', async () => {
    const made = await adarRoute('manual')
    await payload.update({ collection: 'adars', id: made.id, data: { order: 3 }, ...as() })
    expect(await edited('adars', made.id)).toBe(false)
  })
})

describe('an airport edited since an upload', () => {
  it('is marked by a change to an identifier, position or center', async () => {
    for (const data of [
      { faa: 'XAA' },
      { latitude: 40 },
      { longitude: -86 },
      { artcc: 'ZXX' },
      { icao: 'KXAC' },
    ]) {
      const made = await payload.create({
        collection: 'airports',
        data: { icao: 'KXAD' },
        context: { [ADAPTATION_UPLOAD]: true },
      })
      await payload.update({ collection: 'airports', id: made.id, data, ...as() })
      expect(await edited('airports', made.id)).toBe(true)
      await payload.delete({ collection: 'airports', id: made.id })
    }
  })

  it('is not marked by a change to another field, or one with the upload flag', async () => {
    const made = await payload.create({ collection: 'airports', data: { icao: 'KXAD' } })
    await payload.update({ collection: 'airports', id: made.id, data: { name: 'Example' } })
    expect(await edited('airports', made.id)).toBe(false)
    await payload.update({
      collection: 'airports',
      id: made.id,
      data: { latitude: 40 },
      context: { [ADAPTATION_UPLOAD]: true },
      ...as(),
    })
    expect(await edited('airports', made.id)).toBe(false)
  })
})

describe('an aircraft class edited since an upload', () => {
  it('is marked by a change to its types', async () => {
    await payload.update({
      collection: 'aircraft-classes',
      id: jets,
      data: { types: ['B738'] },
      ...as(),
    })
    expect(await edited('aircraft-classes', jets)).toBe(true)
  })

  it('is marked by a change to its carriers', async () => {
    await payload.update({
      collection: 'aircraft-classes',
      id: jets,
      data: { carriers: ['QQA'] },
      ...as(),
    })
    expect(await edited('aircraft-classes', jets)).toBe(true)
  })

  it('is not marked by a change to its label, or one with the upload flag', async () => {
    await payload.update({
      collection: 'aircraft-classes',
      id: jets,
      data: { label: 'Jets' },
      ...as(),
    })
    expect(await edited('aircraft-classes', jets)).toBe(false)
    await payload.update({
      collection: 'aircraft-classes',
      id: jets,
      data: { types: ['B738'] },
      context: { [ADAPTATION_UPLOAD]: true },
      ...as(),
    })
    expect(await edited('aircraft-classes', jets)).toBe(false)
  })
})

describe('deleting an airport or class that routes use', () => {
  const useBoth = async () => {
    // One route lists the airport as both departure and arrival: counted once.
    await createRoute({
      routeString: '..OWEBO.',
      departures: [from],
      arrivals: [from],
      order: 1,
      lowerAltitude: 0,
      upperAltitude: 99900,
      aircraftClasses: [jets],
    })
    await createRoute({
      routeString: '..NUSMM.',
      departures: [to],
      arrivals: [from],
      order: 2,
      lowerAltitude: 0,
      upperAltitude: 99900,
      aircraftClasses: [jets],
    })
  }

  it('refuses an airport, with its code and the routes counted once each', async () => {
    await useBoth()
    await expect(payload.delete({ collection: 'airports', id: from, ...as() })).rejects.toThrow(
      'KXAA is used by 2 routes. Remove it from them first.',
    )
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(2)
  })

  it('names an airport with no ICAO identifier by its FAA one', async () => {
    const faaOnly = await payload.create({ collection: 'airports', data: { faa: 'XX1' } })
    await createRoute({
      routeString: '..OWEBO.',
      departures: [faaOnly.id],
      arrivals: [to],
      order: 1,
      lowerAltitude: 0,
      upperAltitude: 99900,
    })
    await expect(
      payload.delete({ collection: 'airports', id: faaOnly.id, ...as() }),
    ).rejects.toThrow('XX1 is used by 1 route. Remove it from them first.')
  })

  it('refuses a class, with its code and the count', async () => {
    await useBoth()
    await expect(
      payload.delete({ collection: 'aircraft-classes', id: jets, ...as() }),
    ).rejects.toThrow('XJET is used by 2 routes. Remove it from them first.')
  })

  it('refuses a class a route excludes', async () => {
    await createRoute({
      routeString: '..OWEBO.',
      departures: [from],
      arrivals: [to],
      order: 1,
      excludedAircraftClasses: [jets],
    })
    await expect(
      payload.delete({ collection: 'aircraft-classes', id: jets, ...as() }),
    ).rejects.toThrow('XJET is used by 1 route. Remove it from them first.')
  })

  const adr = (adrId: string, data: Record<string, unknown>) =>
    payload.create({
      collection: 'adrs',
      data: {
        artcc: 'ZID',
        adrId,
        airports: [from],
        lowerAltitude: 0,
        upperAltitude: 99900,
        order: 1,
        ...data,
      },
    })

  it("says another center's records use it, and not how many", async () => {
    const remove = () => payload.delete({ collection: 'aircraft-classes', id: jets, ...as() })
    const theirs = { artcc: 'ZYY', aircraftClasses: [jets] }
    const route = { routeString: '..NUSMM.', departures: [from], arrivals: [to], order: 1 }

    await createRoute({ ...route, ...theirs })
    await createRoute({ ...route, ...theirs })
    await expect(remove()).rejects.toThrow(
      "XJET is used by other centers' records. Only those centers can remove it from theirs.",
    )

    await createRoute({ ...route, aircraftClasses: [jets] })
    await adr('QDDEP1', { aircraftClasses: [jets] })
    await adr('QDDEP1', theirs)
    await expect(remove()).rejects.toThrow(
      "XJET is used by 1 route, 1 ADR and other centers' records. Only those centers can remove it from theirs. Only an upload of ADR.xml changes an ADR.",
    )

    const admin = await payload.create({
      collection: 'users',
      data: { email: 'admin@example.com', password: 'example-password', roles: ['cms:admin'] },
    })
    await expect(
      payload.delete({
        collection: 'aircraft-classes',
        id: jets,
        user: admin,
        overrideAccess: false,
      }),
    ).rejects.toThrow(
      'XJET is used by 3 routes and 2 ADRs. Only an upload of ADR.xml changes an ADR.',
    )
  })

  it('refuses a class an ADR includes or excludes, counted beside the routes', async () => {
    const remove = () => payload.delete({ collection: 'aircraft-classes', id: jets, ...as() })

    await adr('QDDEP1', { excludedAircraftClasses: [jets] })
    await expect(remove()).rejects.toThrow(
      'XJET is used by 1 ADR. Only an upload of ADR.xml changes an ADR.',
    )

    await adr('QDDEP2', { aircraftClasses: [jets] })
    await useBoth()
    await expect(remove()).rejects.toThrow(
      'XJET is used by 2 routes and 2 ADRs. Only an upload of ADR.xml changes an ADR.',
    )
  })

  it('deletes an airport or class no route uses', async () => {
    await useBoth()
    const spare = await payload.create({ collection: 'airports', data: { icao: 'KXCC' } })
    const spareClass = await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'XSPR' },
    })
    await payload.delete({ collection: 'airports', id: spare.id, ...as() })
    await payload.delete({ collection: 'aircraft-classes', id: spareClass.id, ...as() })
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(2)
    expect((await payload.count({ collection: 'aircraft-classes' })).totalDocs).toBe(1)
  })

  it('lets an airport go once its routes no longer use it', async () => {
    await useBoth()
    const { docs } = await payload.find({ collection: 'adars', depth: 0 })
    for (const doc of docs) await payload.delete({ collection: 'adars', id: doc.id })
    await payload.delete({ collection: 'airports', id: from, ...as() })
    await payload.delete({ collection: 'aircraft-classes', id: jets, ...as() })
  })
})
