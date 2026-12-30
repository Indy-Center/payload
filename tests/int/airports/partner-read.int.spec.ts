import { Forbidden, isEntityHidden, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * Airports editors and the people an airport names read partners, to pick one for a scenery row.
 * They change none, and the admin's Partners pages stay with the partners editors.
 */

let payload: Payload
let airportsEditor: User
let named: User
let admin: User
let partnersEditor: User
let noRole: User
let noCid: User
let partner: string
let airport: string

const account = (email: string, data: Partial<User> = {}): Promise<User> =>
  payload.create({
    collection: 'users',
    data: { email, password: 'example-password', ...data },
  })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  airportsEditor = await account('airports@example.com', { roles: ['airports:editor'] })
  named = await account('named@example.com', { cid: '9000001' })
  admin = await account('admin@example.com', { roles: ['cms:admin'] })
  partnersEditor = await account('partners@example.com', { roles: ['partners:editor'] })
  noRole = await account('nobody@example.com', { cid: '9000002' })
  noCid = await account('nocid@example.com')

  const category = await payload.create({
    collection: 'partner-categories',
    data: { name: 'Example category', blurb: 'Made-up blurb' },
  })
  // A draft, which the form must still name, to say it isn't published.
  partner = (
    await payload.create({
      collection: 'partners',
      data: { name: 'Example Scenery Shop', category: category.id } as never,
    })
  ).id
  const simulator = await payload.create({
    collection: 'simulators',
    data: { name: 'Example Sim', shortName: 'Example', slug: 'example-sim', order: 0 },
  })
  airport = (
    await payload.create({
      collection: 'airports',
      data: {
        faa: 'XXA',
        editors: ['9000001'],
        scenery: [
          {
            simulators: [simulator.id],
            title: 'Example Field scenery',
            url: 'https://example.com/scenery',
            type: 'freeware',
            by: 'partner',
            partner,
          },
        ],
      },
    })
  ).id
})

const as = (user: User) => ({ user, overrideAccess: false })

const readers: [string, () => User][] = [
  ['an airports editor', () => airportsEditor],
  ['an editor an airport names', () => named],
]

describe.each(readers)('%s', (_, who) => {
  it('lists and reads partners, drafts included', async () => {
    const { docs } = await payload.find({ collection: 'partners', ...as(who()) })
    expect(docs.map(({ name }) => name)).toEqual(['Example Scenery Shop'])
    const read = await payload.findByID({ collection: 'partners', id: partner, ...as(who()) })
    expect(read.name).toBe('Example Scenery Shop')
  })

  it('creates, changes and deletes none', async () => {
    const user = as(who())
    await expect(
      payload.create({ collection: 'partners', data: { name: 'Another Shop' } as never, ...user }),
    ).rejects.toThrow(Forbidden)
    await expect(
      payload.update({ collection: 'partners', id: partner, data: { name: 'Renamed' }, ...user }),
    ).rejects.toThrow(Forbidden)
    await expect(payload.delete({ collection: 'partners', id: partner, ...user })).rejects.toThrow(
      Forbidden,
    )
  })

  it("is given the partner's name with a scenery row", async () => {
    const read = await payload.findByID({
      collection: 'airports',
      id: airport,
      depth: 1,
      ...as(who()),
    })
    expect(read.scenery?.[0].partner).toMatchObject({ name: 'Example Scenery Shop' })
  })
})

describe('anyone else', () => {
  it.each([
    ['an account with a CID no airport lists', () => noRole],
    ['an account with no CID', () => noCid],
  ])('refuses %s a read of partners', async (_, who) => {
    await expect(payload.find({ collection: 'partners', ...as(who()) })).rejects.toThrow(Forbidden)
  })
})

describe('Partners in the admin', () => {
  it('is shown to partners editors and the CMS admin alone', () => {
    const { hidden } = payload.collections.partners.config.admin
    const shown = (user: User) =>
      !isEntityHidden({ hidden, user: { ...user, collection: 'users' } })

    expect([partnersEditor, admin].map(shown)).toEqual([true, true])
    expect([airportsEditor, named].map(shown)).toEqual([false, false])
  })
})
