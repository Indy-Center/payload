import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Adr, User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * Adapted departure routes: a center's routing editors read its own, and nobody writes them through
 * the CMS's API. The records here are made up, and ZYY is a made-up center.
 */

let payload: Payload
let editor: User
let admin: User
let noRole: User
let made: Adr

const NOT_ALLOWED = 'You are not allowed to perform this action.'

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

const line = {
  lineId: 'TSTLINE1',
  transitionFix: 'QQAAA',
  region: 'K9',
  distance: 85,
  lowerAltitude: 0,
  upperAltitude: 23000,
  airports: ['KCMH', 'KLCK'],
  classCriteria: [
    { facility: 'ZYY', code: 'TSTJ', excluded: false },
    { facility: 'ZXX', code: 'TSTJ', excluded: true },
  ],
  applicability: 'direct-or-adapted' as const,
  prefersLine: true,
  routeListKind: 'prohibited' as const,
  routeList: [
    { type: 'AIRWAY', routeId: 'J999' },
    { type: 'DP', routeId: 'QQDEP1' },
  ],
  points: [
    { latitude: 10.123456, longitude: -20.654321 },
    { latitude: 11.5, longitude: -21.25 },
  ],
}

const record = {
  artcc: 'ZID',
  adrId: 'TST-ADR-1',
  lowerAltitude: 0,
  upperAltitude: 99900,
  order: 10,
  autoRouteLimit: 90,
  routeString: '.QQDEP1.QQAAA..',
  procedure: 'QQDEP1',
  protectedAreaOverwrite: 'Prohibit',
  contentCriteria: ['..QQAAA..QQBBB..'],
  faaComment: 'Made-up comment.',
  transitionFixes: [
    { fix: 'QQAAA', region: 'K9', kind: 'explicit' as const, index: 2, procedure: null },
    { fix: 'QQBBB', region: 'K9', kind: 'implicit' as const, index: null, procedure: 'QQDEP1' },
    { fix: 'QQCCC', region: 'K9', kind: 'append' as const, index: null, procedure: null },
  ],
  // Two lines that name the same routes: a listed route is not the row's own id.
  crossingLines: [line, { ...line, lineId: 'TSTLINE2', routeListKind: 'required' as const }],
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'], ['ZID'])
  admin = await account('admin@example.com', ['cms:admin'])
  noRole = await account('nobody@example.com')
  const airport = await payload.create({ collection: 'airports', data: { icao: 'KCMH' } })
  const classOf = async (code: string) =>
    (await payload.create({ collection: 'aircraft-classes', data: { code } })).id
  const criteria = await payload.create({
    collection: 'nav-criteria',
    data: { facility: 'ZYY', eramId: 'TST-ONE' },
  })
  made = await payload.create({
    collection: 'adrs',
    data: {
      ...record,
      airports: [airport.id],
      aircraftClasses: [await classOf('TSTIN')],
      excludedAircraftClasses: [await classOf('TSTOUT')],
      navRequirements: [{ criteria: criteria.id, priority: 1 }],
    },
  })
})

describe('adapted departure routes', () => {
  it('are read, with every field, by a routing editor and the CMS admin', async () => {
    for (const user of [editor, admin]) {
      const found = await payload.findByID({
        collection: 'adrs',
        id: made.id,
        user,
        overrideAccess: false,
      })
      expect(found).toMatchObject({
        ...record,
        airports: [{ code: 'KCMH' }],
        aircraftClasses: [{ code: 'TSTIN' }],
        excludedAircraftClasses: [{ code: 'TSTOUT' }],
        navRequirements: [{ criteria: { title: 'ZYY TST-ONE' }, priority: 1 }],
      })
    }
  })

  it('are not read by a user with no role, or by anyone not signed in', async () => {
    for (const user of [noRole, undefined]) {
      await expect(
        payload.find({ collection: 'adrs', user, overrideAccess: false }),
      ).rejects.toThrow(NOT_ALLOWED)
    }
  })

  it('are created, changed and deleted by nobody', async () => {
    const other = { ...record, adrId: 'TST-ADR-2', airports: made.airports }
    for (const user of [editor, admin, noRole, undefined]) {
      const as = { collection: 'adrs' as const, user, overrideAccess: false }
      await expect(payload.create({ ...as, data: other })).rejects.toThrow(NOT_ALLOWED)
      await expect(payload.update({ ...as, id: made.id, data: { order: 20 } })).rejects.toThrow(
        NOT_ALLOWED,
      )
      await expect(payload.delete({ ...as, id: made.id })).rejects.toThrow(NOT_ALLOWED)
    }
    const { docs } = await payload.find({ collection: 'adrs' })
    expect(docs.map((doc) => [doc.adrId, doc.order])).toEqual([['TST-ADR-1', 10]])
  })

  it('never share an ADR id within a center, and may across two', async () => {
    const airports = (made.airports as { id: string }[]).map(({ id }) => id)
    expect(
      await invalid(payload.create({ collection: 'adrs', data: { ...record, airports } })),
    ).toEqual(['Value must be unique'])
    const other = await payload.create({
      collection: 'adrs',
      data: { ...record, artcc: 'ZYY', airports },
    })
    expect(other.adrId).toBe(made.adrId)
  })

  it("are listed, counted and read for a center's own editors alone", async () => {
    const airports = (made.airports as { id: string }[]).map(({ id }) => id)
    const other = await payload.create({
      collection: 'adrs',
      data: { ...record, artcc: 'ZYY', order: 1, airports },
    })
    const as = { collection: 'adrs' as const, user: editor, overrideAccess: false }

    const listed = await payload.find({ ...as, sort: 'order' })
    expect(listed.docs.map(({ id }) => id)).toEqual([made.id])
    expect(listed.totalDocs).toBe(1)
    expect(await payload.count({ ...as, where: { artcc: { equals: 'ZYY' } } })).toEqual({
      totalDocs: 0,
    })
    await expect(payload.findByID({ ...as, id: other.id })).rejects.toThrow('Not Found')
    expect((await payload.find({ ...as, user: admin })).totalDocs).toBe(2)

    const none = await account('none@example.com', ['routing:editor'])
    await expect(payload.find({ ...as, user: none })).rejects.toThrow(NOT_ALLOWED)
  })
})
