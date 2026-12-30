import { Forbidden, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

let payload: Payload
let airports: User
let admin: User
let routing: User
let noRole: User

beforeAll(async () => {
  payload = await testPayload()
})

async function account(email: string, roles: User['roles'] = []): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles },
  })
}

beforeEach(async () => {
  await resetDatabase(payload)
  airports = await account('airports@example.com', ['airports:editor'])
  admin = await account('admin@example.com', ['cms:admin'])
  routing = await account('routing@example.com', ['routing:editor'])
  noRole = await account('nobody@example.com')
})

const as = (user?: User) => ({ user, overrideAccess: false })

const EXAMPLE = { name: 'Example Flight Sim 9', shortName: 'EFS 9', slug: 'efs-9' }
const OTHER = { name: 'Sample Simulator', shortName: 'Sample', slug: 'sample-sim' }

const create = (data: Record<string, unknown>, user: User | undefined = airports) =>
  payload.create({ collection: 'simulators', data: data as never, ...as(user) })

const change = (id: string, data: Record<string, unknown>, user: User | undefined = airports) =>
  payload.update({ collection: 'simulators', id, data, ...as(user) })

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

describe('who may use simulators', () => {
  it.each([
    ['an airports editor', () => airports],
    ['the CMS admin', () => admin],
  ])('lets %s create and update one', async (_name, who) => {
    const simulator = await create(EXAMPLE, who())
    expect(simulator).toMatchObject({ ...EXAMPLE, order: 0, retired: false })
    const updated = await change(simulator.id, { shortName: 'EFS IX', retired: true }, who())
    expect(updated).toMatchObject({ shortName: 'EFS IX', retired: true, slug: 'efs-9' })
  })

  it.each([
    ['a routing editor', () => routing],
    ['an account with no role', () => noRole],
  ])('lets %s read but not create or update', async (_name, who) => {
    const { id } = await create(EXAMPLE)
    const found = await payload.findByID({ collection: 'simulators', id, ...as(who()) })
    expect(found.name).toBe(EXAMPLE.name)
    expect(await forbidden(create(OTHER, who()))).toBe(NOT_ALLOWED)
    expect(await forbidden(change(id, { name: 'Renamed' }, who()))).toBe(NOT_ALLOWED)
  })

  it('refuses someone signed out', async () => {
    const { id } = await create(EXAMPLE)
    expect(
      await forbidden(payload.findByID({ collection: 'simulators', id, overrideAccess: false })),
    ).toBe(NOT_ALLOWED)
    expect(
      await forbidden(
        payload.create({ collection: 'simulators', data: OTHER as never, overrideAccess: false }),
      ),
    ).toBe(NOT_ALLOWED)
  })

  it.each([
    ['an airports editor', () => airports],
    ['the CMS admin', () => admin],
    ['a routing editor', () => routing],
    ['an account with no role', () => noRole],
  ])('refuses %s a delete', async (_name, who) => {
    const { id } = await create(EXAMPLE)
    expect(await forbidden(payload.delete({ collection: 'simulators', id, ...as(who()) }))).toBe(
      NOT_ALLOWED,
    )
  })
})

describe("a simulator's fields", () => {
  const BAD_SLUG = 'Use lower-case letters, digits and hyphens, such as msfs-2024.'

  it.each(['EFS-9', 'efs 9', 'efs_9'])('refuses the slug "%s"', async (slug) => {
    expect(await invalid(create({ ...EXAMPLE, slug }))).toEqual([BAD_SLUG])
  })

  it('keeps the slug it was first saved with', async () => {
    const { id } = await create(EXAMPLE)
    const CANT = "A simulator's slug can't change: other systems store it."
    expect(await invalid(change(id, { slug: 'efs-10' }))).toEqual([CANT])
    expect(await invalid(change(id, { slug: 'efs-10' }, admin))).toEqual([CANT])
    // Sending the same slug back, as the form does, is no change.
    expect((await change(id, { slug: 'efs-9', order: 3 })).order).toBe(3)
  })

  it.each([
    ['name', { name: EXAMPLE.name }],
    ['slug', { slug: EXAMPLE.slug }],
  ])('refuses a second simulator with the same %s', async (field, clash) => {
    await create(EXAMPLE)
    await expect(create({ ...OTHER, ...clash })).rejects.toMatchObject({
      data: { errors: [{ path: field, message: 'Value must be unique' }] },
    })
  })

  it('needs a name, a short name, a slug and a whole-numbered order', async () => {
    expect(await invalid(create({ order: null }))).toEqual(Array(4).fill('This field is required.'))
    expect(await invalid(create({ ...EXAMPLE, order: 1.5 }))).toEqual(['Use a whole number.'])
  })

  it('lists them by order, then by name', async () => {
    await create({ name: 'C', shortName: 'C', slug: 'c', order: 1 })
    await create({ name: 'B', shortName: 'B', slug: 'b', order: 2 })
    await create({ name: 'A', shortName: 'A', slug: 'a', order: 2 })
    const { docs } = await payload.find({ collection: 'simulators', ...as(noRole) })
    expect(docs.map((one) => one.name)).toEqual(['C', 'A', 'B'])
  })
})
