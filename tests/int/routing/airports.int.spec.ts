import { Forbidden, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { airportCode } from '@/routing/airport'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

let payload: Payload
let editor: User
let admin: User
let noRole: User
let partners: User

beforeAll(async () => {
  payload = await testPayload()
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

const as = (user: User) => ({ user, overrideAccess: false })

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

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'], ['ZID'])
  admin = await account('admin@example.com', ['cms:admin'])
  noRole = await account('nobody@example.com')
  partners = await account('partners@example.com', ['partners:editor'])
})

const create = (data: Record<string, unknown>, user?: User) =>
  payload.create({
    collection: 'airports',
    data: data as never,
    ...(user ? as(user) : { overrideAccess: false }),
  })

describe('who may use airports', () => {
  it.each([
    ['a routing editor', () => editor],
    ['the CMS admin', () => admin],
  ])('lets %s create, read, update and delete one', async (_name, who) => {
    const user = who()
    const airport = await create({ icao: 'KXXA', name: 'Example Field' }, user)
    expect(airport.icao).toBe('KXXA')
    const found = await payload.findByID({ collection: 'airports', id: airport.id, ...as(user) })
    expect(found.name).toBe('Example Field')
    const updated = await payload.update({
      collection: 'airports',
      id: airport.id,
      data: { name: 'Renamed Field' },
      ...as(user),
    })
    expect(updated.name).toBe('Renamed Field')
    await payload.delete({ collection: 'airports', id: airport.id, ...as(user) })
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(0)
  })

  it.each([
    ['a user with no role', () => noRole as User | undefined],
    ['a partners editor', () => partners as User | undefined],
    ['an anonymous request', () => undefined],
  ])('refuses %s all four', async (_name, who) => {
    const user = who()
    const existing = await payload.create({
      collection: 'airports',
      data: { icao: 'KXXB' },
    })
    const options = user ? as(user) : { overrideAccess: false }
    expect(await forbidden(create({ icao: 'KXXC' }, user))).toBe(NOT_ALLOWED)
    expect(
      await forbidden(payload.findByID({ collection: 'airports', id: existing.id, ...options })),
    ).toBe(NOT_ALLOWED)
    expect(
      await forbidden(
        payload.update({
          collection: 'airports',
          id: existing.id,
          data: { name: 'Nope' },
          ...options,
        }),
      ),
    ).toBe(NOT_ALLOWED)
    expect(
      await forbidden(payload.delete({ collection: 'airports', id: existing.id, ...options })),
    ).toBe(NOT_ALLOWED)
  })
})

describe('what an airport must have', () => {
  it('needs an ICAO or an FAA identifier', async () => {
    expect(await invalid(create({ name: 'No code' }, editor))).toEqual([
      'Give the airport an ICAO or an FAA identifier.',
    ])
    expect(await invalid(create({ icao: '  ', faa: '' }, editor))).toEqual([
      'Give the airport an ICAO or an FAA identifier.',
    ])
    expect((await create({ faa: 'XX1' }, editor)).faa).toBe('XX1')
  })

  it('refuses taking the last identifier away', async () => {
    const airport = await create({ faa: 'XX1' }, editor)
    expect(
      await invalid(
        payload.update({
          collection: 'airports',
          id: airport.id,
          data: { faa: '' },
          ...as(editor),
        }),
      ),
    ).toEqual(['Give the airport an ICAO or an FAA identifier.'])
  })

  it('keeps latitude within ±90 and longitude within ±180', async () => {
    expect(await invalid(create({ icao: 'KXXA', latitude: 90.5 }, editor))).toEqual([
      'Latitude is between -90 and 90.',
    ])
    expect(await invalid(create({ icao: 'KXXA', longitude: -180.5 }, editor))).toEqual([
      'Longitude is between -180 and 180.',
    ])
    const ok = await create({ icao: 'KXXA', latitude: -90, longitude: 180 }, editor)
    expect([ok.latitude, ok.longitude]).toEqual([-90, 180])
  })

  it('stores identifiers upper-case', async () => {
    const airport = await create({ icao: ' kxxa ', faa: 'xxa', iata: 'xxa' }, editor)
    expect([airport.icao, airport.faa, airport.iata]).toEqual(['KXXA', 'XXA', 'XXA'])
  })

  it('refuses a repeated identifier, but not two airports with none', async () => {
    await create({ icao: 'KXXA' }, editor)
    expect(await invalid(create({ icao: 'kxxa' }, editor))).toEqual(['Value must be unique'])
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(1)

    await create({ icao: 'KXXB' }, editor)
    await create({ icao: 'KXXC', iata: '' }, editor)
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(3)
  })

  it('starts not edited since an upload', async () => {
    expect((await create({ icao: 'KXXA' }, editor)).editedSinceUpload).toBe(false)
  })

  it('reads with its code, from the ICAO or else the FAA identifier', async () => {
    const both = await create({ icao: 'KXXA', faa: 'XXA' }, editor)
    const faaOnly = await create({ faa: 'XX1' }, editor)
    const read = async (id: string) =>
      (await payload.findByID({ collection: 'airports', id, ...as(editor) })).code
    expect(await read(both.id)).toBe('KXXA')
    expect(await read(faaOnly.id)).toBe('XX1')
  })
})

describe('airportCode', () => {
  it('is the ICAO identifier when there is one, else the FAA one', () => {
    expect(airportCode({ icao: 'KXXA', faa: 'XXA' })).toBe('KXXA')
    expect(airportCode({ icao: null, faa: 'XX1' })).toBe('XX1')
    expect(airportCode({ faa: 'XX1' })).toBe('XX1')
  })
})
