import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * Fixes, airways, departure procedures and arrival procedures: routing editors read them, and
 * nobody writes them through the CMS's API. The records here are made up.
 */

let payload: Payload
let editor: User
let admin: User
let noRole: User

const NOT_ALLOWED = 'You are not allowed to perform this action.'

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
  editor = await account('editor@example.com', ['routing:editor'])
  admin = await account('admin@example.com', ['cms:admin'])
  noRole = await account('nobody@example.com')
})

const fix = {
  fixId: 'QQAAA',
  region: 'X1',
  kind: 'WAYPOINT',
  name: 'QQAAA',
  latitude: 10.123456,
  longitude: -20.654321,
  inArea: true,
}

const airway = {
  airwayId: 'Q9999',
  // Not in alphabetical order: the route's order is what is kept.
  fixes: [
    { fixId: 'QQCCC', region: 'X1' },
    { fixId: 'QQAAA', region: 'X1' },
    { fixId: 'QQBBB', region: 'X2' },
  ],
}

const procedure = {
  procedureId: 'QQDEP1',
  rnav: true,
  commonRoute: [
    { fixId: 'QQBBB', region: 'X1' },
    { fixId: 'QQAAA', region: 'X1' },
  ],
  // Two airports with a runway transition of one name, and transitions that share a fix.
  airports: [
    {
      airport: 'KCMH',
      runwayTransitions: [
        {
          transitionId: 'RW99',
          fixes: [
            { fixId: 'QQEEE', region: 'X1' },
            { fixId: 'QQBBB', region: 'X1' },
          ],
        },
        { transitionId: 'RW98', fixes: [{ fixId: 'QQBBB', region: 'X1' }] },
      ],
    },
    {
      airport: 'KLCK',
      runwayTransitions: [{ transitionId: 'RW99', fixes: [{ fixId: 'QQFFF', region: 'X1' }] }],
    },
  ],
  transitions: [
    {
      transitionId: 'QQDDD',
      fixes: [
        { fixId: 'QQAAA', region: 'X1' },
        { fixId: 'QQDDD', region: 'X1' },
      ],
    },
    { transitionId: 'QQCCC', fixes: [{ fixId: 'QQAAA', region: 'X1' }] },
  ],
}

const arrival = { procedureId: 'QQARR2', rnav: true, airports: ['QQA', 'QQB'] }

const collections = [
  { slug: 'fixes', record: fix, key: 'fixId', change: { name: 'Changed' } },
  { slug: 'airways', record: airway, key: 'airwayId', change: { fixes: [] } },
  { slug: 'departure-procedures', record: procedure, key: 'procedureId', change: { rnav: false } },
  { slug: 'arrival-procedures', record: arrival, key: 'procedureId', change: { airports: [] } },
] as const

describe.each(collections)('$slug', ({ slug, record, key, change }) => {
  let id: string

  beforeEach(async () => {
    id = (await payload.create({ collection: slug, data: record as never })).id
  })

  it('are read, with every field, by a routing editor and the CMS admin', async () => {
    for (const user of [editor, admin]) {
      const found = await payload.findByID({ collection: slug, id, user, overrideAccess: false })
      expect(found).toMatchObject(record)
    }
  })

  it('are not read by a user with no role, or by anyone not signed in', async () => {
    for (const user of [noRole, undefined]) {
      await expect(payload.find({ collection: slug, user, overrideAccess: false })).rejects.toThrow(
        NOT_ALLOWED,
      )
    }
  })

  it('are created, changed and deleted by nobody', async () => {
    const other = { ...record, [key]: 'QQZZZ' }
    for (const user of [editor, admin, noRole, undefined]) {
      const as = { collection: slug, user, overrideAccess: false }
      await expect(payload.create({ ...as, data: other as never })).rejects.toThrow(NOT_ALLOWED)
      await expect(payload.update({ ...as, id, data: change as never })).rejects.toThrow(
        NOT_ALLOWED,
      )
      await expect(payload.delete({ ...as, id })).rejects.toThrow(NOT_ALLOWED)
    }
    const { docs } = await payload.find({ collection: slug })
    expect(docs).toHaveLength(1)
    expect(docs[0]).toMatchObject(record)
  })

  it('never share a key', async () => {
    expect(
      await invalid(payload.create({ collection: slug, data: { ...record, ...change } as never })),
    ).toEqual(['Value must be unique'])
  })
})

describe('fixes of one name', () => {
  it('are both kept when their regions differ, and refused when they are the same', async () => {
    await payload.create({ collection: 'fixes', data: fix })
    await payload.create({ collection: 'fixes', data: { ...fix, region: 'X2', latitude: 50 } })

    expect(
      await invalid(
        payload.create({ collection: 'fixes', data: { ...fix, region: 'X2', latitude: 60 } }),
      ),
    ).toEqual(['Value must be unique'])

    const { docs } = await payload.find({ collection: 'fixes', sort: 'region' })
    expect(docs.map(({ fixId, region, latitude }) => [fixId, region, latitude])).toEqual([
      ['QQAAA', 'X1', 10.123456],
      ['QQAAA', 'X2', 50],
    ])
  })
})
