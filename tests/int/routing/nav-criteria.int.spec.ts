import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { NavCriterion, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * Navigation criteria: routing editors read them, and nobody writes them through the CMS's API.
 * The criteria here are made up.
 */

let payload: Payload
let editor: User
let admin: User
let noRole: User
let made: NavCriterion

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

const criteria = {
  eramId: 'XX-DEPARTURE',
  group: 'Q1',
  equipmentAnyOf: ['G', 'I'],
  equipmentAllOf: ['R', 'D'],
  surveillanceAnyOf: ['CEH'],
  qualificationJoin: 'any' as const,
  qualifications: [{ navClass: 'RNV', phase: 'D', level: 1, method: 'Unspecified' }],
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'])
  admin = await account('admin@example.com', ['cms:admin'])
  noRole = await account('nobody@example.com')
  made = await payload.create({ collection: 'nav-criteria', data: criteria })
})

describe('navigation criteria', () => {
  it('are read, with every field, by a routing editor and the CMS admin', async () => {
    for (const user of [editor, admin]) {
      const found = await payload.findByID({
        collection: 'nav-criteria',
        id: made.id,
        user,
        overrideAccess: false,
      })
      expect(found).toMatchObject(criteria)
    }
  })

  it('are not read by a user with no role, or by anyone not signed in', async () => {
    for (const user of [noRole, undefined]) {
      await expect(
        payload.find({ collection: 'nav-criteria', user, overrideAccess: false }),
      ).rejects.toThrow(NOT_ALLOWED)
    }
  })

  it('are created, changed and deleted by nobody', async () => {
    for (const user of [editor, admin, noRole, undefined]) {
      const as = { collection: 'nav-criteria' as const, user, overrideAccess: false }
      await expect(payload.create({ ...as, data: { eramId: 'XX-OTHER' } })).rejects.toThrow(
        NOT_ALLOWED,
      )
      await expect(payload.update({ ...as, id: made.id, data: { group: 'Q2' } })).rejects.toThrow(
        NOT_ALLOWED,
      )
      await expect(payload.delete({ ...as, id: made.id })).rejects.toThrow(NOT_ALLOWED)
    }
    const { docs } = await payload.find({ collection: 'nav-criteria' })
    expect(docs.map((doc) => [doc.eramId, doc.group])).toEqual([['XX-DEPARTURE', 'Q1']])
  })

  it('never share an ERAM id', async () => {
    expect(
      await invalid(
        payload.create({ collection: 'nav-criteria', data: { eramId: 'XX-DEPARTURE' } }),
      ),
    ).toEqual(['Value must be unique'])
  })
})
