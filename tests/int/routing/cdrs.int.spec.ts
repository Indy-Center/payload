import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Cdr, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * Coded departure routes: routing editors read them, and nobody writes them through the CMS's API.
 * The records here are made up.
 */

let payload: Payload
let editor: User
let admin: User
let noRole: User
let made: Cdr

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

const record = {
  code: 'XAAXBBQ1',
  origin: 'KXAA',
  destination: 'KXBB',
  departureFix: 'QQAAA',
  routeString: 'KXAA QQAAA Q999 QQBBB KXBB',
  departureCenter: 'ZXA',
  arrivalCenter: 'ZXB',
  traversedCenters: 'ZXA ZXB',
  coordinationRequired: true,
  play: 'MADE UP PLAY',
  navEquipment: 3,
}

/** Only what a record must have. */
const bare = {
  code: 'XAAXBBQ2',
  origin: 'KXAA',
  destination: 'KXBB',
  routeString: 'KXAA QQAAA KXBB',
  coordinationRequired: false,
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'])
  admin = await account('admin@example.com', ['cms:admin'])
  noRole = await account('nobody@example.com')
  made = await payload.create({ collection: 'cdrs', data: record })
})

describe('coded departure routes', () => {
  it('are read, with every field, by a routing editor and the CMS admin', async () => {
    for (const user of [editor, admin]) {
      const found = await payload.findByID({
        collection: 'cdrs',
        id: made.id,
        user,
        overrideAccess: false,
      })
      expect(found).toMatchObject(record)
    }
  })

  it('are not read by a user with no role, or by anyone not signed in', async () => {
    for (const user of [noRole, undefined]) {
      await expect(
        payload.find({ collection: 'cdrs', user, overrideAccess: false }),
      ).rejects.toThrow(NOT_ALLOWED)
    }
  })

  it('are created, changed and deleted by nobody', async () => {
    for (const user of [editor, admin, noRole, undefined]) {
      const as = { collection: 'cdrs' as const, user, overrideAccess: false }
      await expect(payload.create({ ...as, data: bare })).rejects.toThrow(NOT_ALLOWED)
      await expect(
        payload.update({ ...as, id: made.id, data: { coordinationRequired: false } }),
      ).rejects.toThrow(NOT_ALLOWED)
      await expect(payload.delete({ ...as, id: made.id })).rejects.toThrow(NOT_ALLOWED)
    }
    const { docs } = await payload.find({ collection: 'cdrs' })
    expect(docs.map((doc) => [doc.code, doc.coordinationRequired])).toEqual([['XAAXBBQ1', true]])
  })

  it('leave an empty equipment number null', async () => {
    const found = await payload.create({ collection: 'cdrs', data: bare })
    expect(found).toMatchObject({ ...bare, navEquipment: null })
  })

  it('refuse an equipment number outside 1 to 3', async () => {
    for (const [navEquipment, message] of [
      [0, '0 is less than the min allowed Value of 1.'],
      [4, '4 is greater than the max allowed Value of 3.'],
    ] as const) {
      expect(
        await invalid(payload.create({ collection: 'cdrs', data: { ...bare, navEquipment } })),
      ).toEqual([message])
    }
  })

  it('never share a code', async () => {
    expect(await invalid(payload.create({ collection: 'cdrs', data: record }))).toEqual([
      'Value must be unique',
    ])
  })
})
