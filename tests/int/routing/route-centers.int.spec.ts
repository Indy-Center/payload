import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest, Where } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_120520_route_centers'
import type { Adar, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * Whose a route is: a center's routing editors read and change its own and no one else's, and a new
 * one takes its maker's center. ZYY and ZQQ are made-up centers, and the routes are made up.
 */

let payload: Payload
/** ZYY's editor, one of both centers, and a routing editor of none. */
let zyy: User
let both: User
let none: User
let admin: User
let airport: string

const NOT_ALLOWED = 'You are not allowed to perform this action.'

beforeAll(async () => {
  payload = await testPayload()
})

const account = (name: string, roles: User['roles'], artccs: string[] = []) =>
  payload.create({
    collection: 'users',
    data: { email: `${name}@example.com`, password: 'example-password', roles, artccs },
  })

beforeEach(async () => {
  await resetDatabase(payload)
  zyy = await account('zyy', ['routing:editor'], ['ZYY'])
  both = await account('both', ['routing:editor'], ['ZID', 'ZYY'])
  none = await account('none', ['routing:editor'])
  admin = await account('admin', ['cms:admin'])
  airport = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
})

const route = (extra: Record<string, unknown>) =>
  ({
    routeString: '..QQAAA.',
    departures: [airport],
    arrivals: [airport],
    order: 10,
    ...extra,
  }) as never

const as = (user: User) => ({ collection: 'adars' as const, user, overrideAccess: false })

/** A route as an upload or the migration leaves it. */
const stored = (extra: Record<string, unknown>) =>
  payload.create({ collection: 'adars', data: route(extra) })
const make = (user: User, extra: Record<string, unknown> = {}) =>
  payload.create({ ...as(user), data: route(extra) })
const read = (id: string) => payload.findByID({ collection: 'adars', id, depth: 0 })

describe("another center's routes", () => {
  let own: Adar
  let other: Adar

  beforeEach(async () => {
    // The other's sorts first, and would be first in any list that let it in.
    other = await stored({ artcc: 'ZID', source: 'adar', adarId: 'QD1', order: 1 })
    own = await stored({ artcc: 'ZYY', source: 'adar', adarId: 'QD1', order: 2 })
  })

  it('are not listed, sorted among, filtered to or counted', async () => {
    const listed = await payload.find({ ...as(zyy), sort: 'order', limit: 1 })
    expect(listed.docs.map(({ id }) => id)).toEqual([own.id])
    expect(listed).toMatchObject({ totalDocs: 1, totalPages: 1, hasNextPage: false })

    const where: Where = { or: [{ artcc: { equals: 'ZID' } }, { order: { equals: 1 } }] }
    expect((await payload.find({ ...as(zyy), where })).totalDocs).toBe(0)
    expect(await payload.count({ ...as(zyy), where })).toEqual({ totalDocs: 0 })
    expect(await payload.count(as(zyy))).toEqual({ totalDocs: 1 })
  })

  it('are refused by id: to read, change, delete or duplicate', async () => {
    const { id } = other
    await expect(payload.findByID({ ...as(zyy), id })).rejects.toThrow('Not Found')
    await expect(payload.update({ ...as(zyy), id, data: { order: 9 } })).rejects.toThrow(
      NOT_ALLOWED,
    )
    await expect(payload.delete({ ...as(zyy), id })).rejects.toThrow(NOT_ALLOWED)
    await expect(payload.duplicate({ ...as(zyy), id })).rejects.toThrow(NOT_ALLOWED)
    expect(await read(id)).toMatchObject({ order: 1, updatedAt: other.updatedAt })
    expect((await payload.count({ collection: 'adars' })).totalDocs).toBe(2)
  })

  it('are left by a change or delete of many', async () => {
    const where = { id: { exists: true } }
    const changed = await payload.update({ ...as(zyy), where, data: { order: 9 } })
    expect(changed.docs.map(({ id }) => id)).toEqual([own.id])
    expect((await read(other.id)).order).toBe(1)

    const deleted = await payload.delete({ ...as(zyy), where })
    expect(deleted.docs.map(({ id }) => id)).toEqual([own.id])
    expect((await payload.find({ collection: 'adars' })).docs.map(({ id }) => id)).toEqual([
      other.id,
    ])
  })

  it('are all there for who edits for both, and for the CMS admin', async () => {
    for (const user of [both, admin]) {
      expect((await payload.find(as(user))).totalDocs).toBe(2)
      await payload.update({ ...as(user), id: other.id, data: { adminComment: 'Example' } })
      expect((await payload.findByID({ ...as(user), id: own.id })).artcc).toBe('ZYY')
    }
  })

  it('are all refused an editor of no center, and someone with a center and no role', async () => {
    const noRole = await account('no-role', [], ['ZYY'])
    for (const user of [none, noRole]) {
      await expect(payload.find(as(user))).rejects.toThrow(NOT_ALLOWED)
      await expect(payload.findByID({ ...as(user), id: own.id })).rejects.toThrow(NOT_ALLOWED)
      await expect(payload.update({ ...as(user), id: own.id, data: { order: 9 } })).rejects.toThrow(
        NOT_ALLOWED,
      )
      await expect(payload.delete({ ...as(user), id: own.id })).rejects.toThrow(NOT_ALLOWED)
    }
  })

  it('may have the same ADAR id, once in each center', async () => {
    expect(own.adarId).toBe(other.adarId)
    expect(await invalid(stored({ artcc: 'ZYY', source: 'adar', adarId: 'QD1' }))).toEqual([
      'Value must be unique',
    ])
  })
})

describe('a route made by hand', () => {
  const event = {
    name: 'Example event',
    start: '2027-01-10T18:00:00.000Z',
    end: '2027-01-10T22:00:00.000Z',
  }

  it("takes its maker's center, an event route too", async () => {
    expect((await make(zyy)).artcc).toBe('ZYY')
    expect((await make(zyy, { order: null, event })).artcc).toBe('ZYY')
  })

  it('takes the one chosen by a maker of several, and is refused without', async () => {
    expect((await make(both, { artcc: 'ZYY' })).artcc).toBe('ZYY')
    expect((await make(both, { artcc: ' zid ' })).artcc).toBe('ZID')
    expect(await invalid(make(both))).toEqual(['Choose which center the route is for.'])
  })

  it("is refused for a center that isn't its maker's", async () => {
    expect(await invalid(make(zyy, { artcc: 'ZID' }))).toEqual(["You aren't an editor for ZID."])
    expect(await invalid(make(both, { artcc: 'ZQQ' }))).toEqual(["You aren't an editor for ZQQ."])
  })

  it('is refused to a maker of no center, whatever they send', async () => {
    for (const extra of [{}, { artcc: 'ZID' }])
      expect(await invalid(make(none, extra))).toEqual(["You aren't an editor for any center."])
  })

  it('takes any center the CMS admin gives', async () => {
    expect((await make(admin, { artcc: 'ZQQ' })).artcc).toBe('ZQQ')
    expect(await invalid(make(admin))).toEqual(['Choose which center the route is for.'])
    expect(await invalid(make(admin, { artcc: 'ZQ' }))).toEqual([
      'Give the center by its three-character id, such as ZID.',
    ])
  })

  it('has no center but one it is given, past access', async () => {
    expect(await invalid(stored({}))).toEqual([
      'Give the center by its three-character id, such as ZID.',
    ])
  })
})

describe('the source and the center', () => {
  it('are not set by an editor, or the CMS admin, on a route that is there', async () => {
    const made = await stored({ artcc: 'ZID' })
    for (const user of [both, admin]) {
      const updated = await payload.update({
        ...as(user),
        id: made.id,
        data: { source: 'adar', artcc: 'ZYY', order: 3 },
      })
      expect(updated).toMatchObject({ source: 'manual', artcc: 'ZID', order: 3 })
    }
  })

  it('leave a new route manual, whatever source is sent', async () => {
    for (const user of [zyy, admin])
      expect((await make(user, { artcc: 'ZYY', source: 'adar' })).source).toBe('manual')
  })

  it("make a copy of a file's route a manual one of its center, with no ADAR id", async () => {
    const original = await stored({ artcc: 'ZYY', source: 'adar', adarId: 'QD1' })
    const copy = await payload.duplicate({ ...as(zyy), id: original.id })
    expect(copy).toMatchObject({
      source: 'manual',
      artcc: 'ZYY',
      adarId: null,
      routeString: '..QQAAA.',
    })
    expect(
      await invalid(payload.duplicate({ ...as(zyy), id: original.id, data: { artcc: 'ZID' } })),
    ).toEqual(["You aren't an editor for ZID."])
  })
})

describe('the migration', () => {
  const args = () => ({
    db: (payload.db as unknown as PostgresAdapter).drizzle,
    payload,
    req: {} as PayloadRequest,
  })
  const adr = (artcc: string, adrId: string) =>
    payload.create({
      collection: 'adrs',
      data: {
        artcc,
        adrId,
        airports: [airport],
        lowerAltitude: 0,
        upperAltitude: 99900,
        order: 1,
      },
    })

  it("makes every stored route and ADR ZID's, and changes nothing else of them", async () => {
    const before = [
      await stored({ artcc: 'ZID', source: 'adar', adarId: 'QD1' }),
      await stored({ artcc: 'ZID' }),
    ]
    const adrBefore = await adr('ZID', 'QDDEP1')

    await migration.down(args())
    await migration.up(args())

    for (const { id, publicId, adarId, updatedAt } of before)
      expect(await read(id)).toMatchObject({ artcc: 'ZID', publicId, adarId, updatedAt })
    expect(await payload.findByID({ collection: 'adrs', id: adrBefore.id })).toMatchObject({
      artcc: 'ZID',
      adrId: 'QDDEP1',
      updatedAt: adrBefore.updatedAt,
    })
    // The pairs are unique again, not the ids alone.
    await stored({ artcc: 'ZYY', source: 'adar', adarId: 'QD1' })
    expect(await invalid(stored({ artcc: 'ZID', source: 'adar', adarId: 'QD1' }))).toEqual([
      'Value must be unique',
    ])
  })

  it("does not go back while a record is another center's, and names each", async () => {
    await stored({ artcc: 'ZID', source: 'adar', adarId: 'QD1' })
    await stored({ artcc: 'ZYY', source: 'adar', adarId: 'QD1' })
    await adr('ZYY', 'QDDEP1')

    await expect(migration.down(args())).rejects.toThrow(
      "These records are not ZID's: ZYY ADR QDDEP1; ZYY route QD1. Nothing was changed.",
    )
  })
})
