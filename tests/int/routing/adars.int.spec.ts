import { Forbidden, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

let payload: Payload
let editor: User
let noRole: User
let from: string
let to: string
let jets: string
let props: string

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

const NOT_ALLOWED = 'You are not allowed to perform this action.'

async function forbidden(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Forbidden) return error.message
    throw error
  }
  throw new Error('Expected the request to be refused')
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'], ['ZID'])
  noRole = await account('nobody@example.com')
  from = (await payload.create({ collection: 'airports', data: { icao: 'KXAA' } })).id
  to = (await payload.create({ collection: 'airports', data: { icao: 'KXBB' } })).id
  jets = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XJET' } })).id
  props = (await payload.create({ collection: 'aircraft-classes', data: { code: 'XPRP' } })).id
})

const route = (extra: Record<string, unknown> = {}) => ({
  artcc: 'ZID',
  routeString: '..OWEBO..NUSMM.ANTHM5.',
  departures: [from],
  arrivals: [to],
  order: 10,
  ...extra,
})

const makeCriteria = async (facility: string, eramId: string) =>
  (await payload.create({ collection: 'nav-criteria', data: { facility, eramId } })).id

const create = (extra: Record<string, unknown> = {}, user: User = editor) =>
  payload.create({ collection: 'adars', data: route(extra) as never, ...as(user) })

describe('who may use routes', () => {
  it('refuses a user with no role each of them', async () => {
    const made = await create()
    const refused = async (promise: Promise<unknown>) => {
      expect(await forbidden(promise)).toBe(NOT_ALLOWED)
    }
    await refused(create({}, noRole))
    await refused(payload.findByID({ collection: 'adars', id: made.id, ...as(noRole) }))
    await refused(payload.find({ collection: 'adars', ...as(noRole) }))
    await refused(
      payload.update({ collection: 'adars', id: made.id, data: { order: 1 }, ...as(noRole) }),
    )
    await refused(payload.delete({ collection: 'adars', id: made.id, ...as(noRole) }))
  })

  it('refuses a visitor who is not signed in', async () => {
    expect(await forbidden(payload.find({ collection: 'adars', overrideAccess: false }))).toBe(
      NOT_ALLOWED,
    )
  })

  it('lets a routing editor edit and delete one', async () => {
    const made = await create()
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { adminComment: 'Example note' },
      ...as(editor),
    })
    expect(updated.adminComment).toBe('Example note')
    await payload.delete({ collection: 'adars', id: made.id, ...as(editor) })
    expect((await payload.find({ collection: 'adars', ...as(editor) })).totalDocs).toBe(0)
  })
})

describe('a manual route', () => {
  it('saves with a route string, one departure, one arrival and an order', async () => {
    const made = await create()
    expect(made.source).toBe('manual')
    expect(made.lowerAltitude).toBe(0)
    expect(made.upperAltitude).toBe(99900)
    expect(made.aircraftClasses ?? []).toEqual([])
    expect(made.navRequirements ?? []).toEqual([])
    expect(made.adarId ?? null).toBeNull()
    expect(made.editedSinceUpload).toBe(false)
  })

  it('gets its own public id, different from another route', async () => {
    const one = await create()
    const two = await create()
    expect(one.publicId).toMatch(/^[0-9a-f-]{36}$/)
    expect(two.publicId).not.toBe(one.publicId)
  })

  it('keeps its public id when edited', async () => {
    const made = await create()
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { order: 3 },
      ...as(editor),
    })
    expect(updated.publicId).toBe(made.publicId)
  })

  it('ignores a public id sent on create', async () => {
    const made = await create({ publicId: 'chosen-by-the-editor' })
    expect(made.publicId).toMatch(/^[0-9a-f-]{36}$/)
    expect(made.publicId).not.toBe('chosen-by-the-editor')
  })

  it('keeps its public id when an edit sends another', async () => {
    const made = await create()
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { publicId: 'chosen-by-the-editor' } as never,
      ...as(editor),
    })
    expect(updated.publicId).toBe(made.publicId)
    const stored = await payload.findByID({ collection: 'adars', id: made.id, ...as(editor) })
    expect(stored.publicId).toBe(made.publicId)
  })

  it('does not mark an ADAR route edited for a public id sent alone', async () => {
    const made = await payload.create({
      collection: 'adars',
      data: route({ source: 'adar', adarId: 'X-3' }) as never,
      overrideAccess: true,
    })
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { publicId: 'chosen-by-the-editor' } as never,
      ...as(editor),
    })
    expect(updated.publicId).toBe(made.publicId)
    expect(updated.editedSinceUpload).toBe(false)
  })

  it('saves the route string in upper-case', async () => {
    expect((await create({ routeString: ' ..owebo..nusmm.anthm5. ' })).routeString).toBe(
      '..OWEBO..NUSMM.ANTHM5.',
    )
  })

  it('takes classes, requirements and an auto-route limit', async () => {
    const made = await create({
      aircraftClasses: [jets],
      excludedAircraftClasses: [props],
      // Two facilities' criteria of one id are two criteria.
      navRequirements: [
        { criteria: await makeCriteria('ZID', 'QD-ONE'), priority: 2 },
        { criteria: await makeCriteria('ZYY', 'QD-ONE') },
      ],
      autoRouteLimit: 5,
    })
    const read = await payload.findByID({ collection: 'adars', id: made.id, ...as(editor) })
    expect(read).toMatchObject({
      aircraftClasses: [{ code: 'XJET' }],
      excludedAircraftClasses: [{ code: 'XPRP' }],
      navRequirements: [
        { criteria: { title: 'ZID QD-ONE' }, priority: 2 },
        { criteria: { title: 'ZYY QD-ONE' } },
      ],
      autoRouteLimit: 5,
    })
  })
})

describe('the refusals', () => {
  const routeStringMessage =
    "A route string is written in ADAR's dotted form, such as ..OWEBO..NUSMM.ANTHM5., using letters, digits, dots, / and +."

  it.each(['', 'AB CD', 'AB-CD', 'AB_CD', 'A'.repeat(98)])(
    'refuses the route string %j',
    async (routeString) => {
      expect(await invalid(create({ routeString }))).toContain(routeStringMessage)
    },
  )

  it('refuses a manual route with no route string, a silent one sent or not', async () => {
    expect(await invalid(create({ routeString: null }))).toEqual([routeStringMessage])
    expect(
      await invalid(create({ routeString: null, silentRouteString: '..QQAAA..QQBBB.' })),
    ).toEqual([routeStringMessage])
  })

  it('accepts a route string of 97 characters with / and +', async () => {
    expect((await create({ routeString: `${'A'.repeat(94)}./+` })).routeString).toHaveLength(97)
  })

  it('refuses a route with no departure', async () => {
    expect(await invalid(create({ departures: [] }))).toContain(
      'Give the route at least one departure airport.',
    )
  })

  it('refuses a route with no arrival', async () => {
    expect(await invalid(create({ arrivals: [] }))).toContain(
      'Give the route at least one arrival airport.',
    )
  })

  it.each([
    { lowerAltitude: -1 },
    { upperAltitude: 100000 },
    { lowerAltitude: 1000.5 },
    { upperAltitude: -5 },
  ])('refuses the altitudes %j', async (altitudes) => {
    expect(await invalid(create(altitudes))).toContain('Altitudes are between 0 and 99,900 feet.')
  })

  it('refuses a lower altitude above the upper', async () => {
    expect(await invalid(create({ lowerAltitude: 5000, upperAltitude: 4000 }))).toContain(
      "The lower altitude can't be above the upper.",
    )
  })

  it('accepts equal altitudes', async () => {
    expect((await create({ lowerAltitude: 4000, upperAltitude: 4000 })).lowerAltitude).toBe(4000)
  })

  it('refuses a navigation requirement listed twice', async () => {
    const criteria = await makeCriteria('ZID', 'QD-ONE')
    expect(
      await invalid(create({ navRequirements: [{ criteria }, { criteria, priority: 2 }] })),
    ).toContain('Each navigation requirement can be listed once.')
  })

  it('refuses a navigation requirement that names no criteria', async () => {
    expect(await invalid(create({ navRequirements: [{ priority: 1 }] }))).toEqual([
      'This field is required.',
    ])
  })

  it('refuses a permanent route with no order', async () => {
    expect(await invalid(create({ order: null }))).toContain(
      "Give a permanent route an order: lower is preferred, and it ranks among ADAR's.",
    )
  })

  it('refuses an order that is not whole', async () => {
    expect(await invalid(create({ order: 1.5 }))).toContain('Use a whole number.')
  })

  it('refuses a second route with the same ADAR id', async () => {
    await payload.create({
      collection: 'adars',
      data: route({ source: 'adar', adarId: 'X-1' }) as never,
      overrideAccess: true,
    })
    expect(
      await invalid(
        payload.create({
          collection: 'adars',
          data: route({ source: 'adar', adarId: 'X-1' }) as never,
          overrideAccess: true,
        }),
      ),
    ).toEqual(['Value must be unique'])
  })
})

describe('an event route', () => {
  const event = {
    name: 'Example event',
    start: '2027-01-10T18:00:00.000Z',
    end: '2027-01-10T22:00:00.000Z',
  }

  it('saves without an order', async () => {
    const made = await create({ order: null, event })
    expect(made.event?.name).toBe('Example event')
    expect(made.order ?? null).toBeNull()
  })

  it('may carry an order', async () => {
    expect((await create({ order: 4, event })).order).toBe(4)
  })

  it.each([
    { name: 'Example event' },
    { start: event.start, end: event.end },
    { name: 'Example event', start: event.start },
    { name: 'Example event', end: event.end },
  ])('refuses an event with only some parts: %j', async (partial) => {
    expect(await invalid(create({ event: partial }))).toContain(
      'An event route needs a name, a start and an end.',
    )
  })

  it('refuses an end that is not after the start', async () => {
    const same = { ...event, end: event.start }
    expect(await invalid(create({ event: same }))).toContain(
      "The event's end must be after its start.",
    )
    const before = { ...event, end: '2027-01-10T17:00:00.000Z' }
    expect(await invalid(create({ event: before }))).toContain(
      "The event's end must be after its start.",
    )
  })
})

describe('a route from the ADAR file', () => {
  it('is edited like any other', async () => {
    const made = await payload.create({
      collection: 'adars',
      data: route({ source: 'adar', adarId: 'X-2', faaComment: 'Example comment' }) as never,
      overrideAccess: true,
    })
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { order: 2 },
      ...as(editor),
    })
    expect(updated.order).toBe(2)
    expect(updated.adarId).toBe('X-2')
    expect(updated.source).toBe('adar')
  })

  const fromFile = (extra: Record<string, unknown>) =>
    payload.create({
      collection: 'adars',
      data: route({ source: 'adar', adarId: 'X-4', ...extra }) as never,
      overrideAccess: true,
    })

  it('may be silent, and is edited without a route string', async () => {
    const made = await fromFile({ routeString: null, silentRouteString: '..QQAAA..QQBBB.' })
    const updated = await payload.update({
      collection: 'adars',
      id: made.id,
      data: { adminComment: 'Example note' },
      ...as(editor),
    })
    expect(updated).toMatchObject({ routeString: null, silentRouteString: '..QQAAA..QQBBB.' })
  })

  it('refuses a route string on a silent one, and neither on any', async () => {
    const made = await fromFile({ routeString: null, silentRouteString: '..QQAAA..QQBBB.' })
    const edit = (data: Record<string, unknown>) =>
      invalid(payload.update({ collection: 'adars', id: made.id, data, ...as(editor) }))

    expect(await edit({ routeString: '..QQCCC.' })).toEqual([
      'A silent route has a silent route string in place of a route string.',
    ])
    expect(await edit({ silentRouteString: null })).toEqual([
      "A route string is written in ADAR's dotted form, such as ..OWEBO..NUSMM.ANTHM5., using letters, digits, dots, / and +.",
    ])
  })
})
