import { Forbidden, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

let payload: Payload
let editor: User
let noRole: User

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
})

const create = (data: Record<string, unknown>, user: User = editor) =>
  payload.create({ collection: 'aircraft-classes', data: data as never, ...as(user) })

describe('who may use aircraft classes', () => {
  it('lets a routing editor create, edit and delete one', async () => {
    const made = await create({ code: 'XJET', label: 'Jets', types: ['B738'] })
    const updated = await payload.update({
      collection: 'aircraft-classes',
      id: made.id,
      data: { label: 'Example jets' },
      ...as(editor),
    })
    expect(updated.label).toBe('Example jets')
    await payload.delete({ collection: 'aircraft-classes', id: made.id, ...as(editor) })
    const left = await payload.find({ collection: 'aircraft-classes', ...as(editor) })
    expect(left.totalDocs).toBe(0)
  })

  it('refuses a user with no role each of them', async () => {
    const made = await create({ code: 'XJET' })
    const refused = async (promise: Promise<unknown>) => {
      expect(await forbidden(promise)).toBe(NOT_ALLOWED)
    }
    await refused(create({ code: 'XTWO' }, noRole))
    await refused(payload.findByID({ collection: 'aircraft-classes', id: made.id, ...as(noRole) }))
    await refused(
      payload.update({
        collection: 'aircraft-classes',
        id: made.id,
        data: { label: 'x' },
        ...as(noRole),
      }),
    )
    await refused(payload.delete({ collection: 'aircraft-classes', id: made.id, ...as(noRole) }))
  })

  it('refuses a visitor who is not signed in', async () => {
    expect(
      await forbidden(payload.find({ collection: 'aircraft-classes', overrideAccess: false })),
    ).toBe(NOT_ALLOWED)
  })
})

describe('an aircraft class code', () => {
  it('is saved in upper-case', async () => {
    expect((await create({ code: ' natj ' })).code).toBe('NATJ')
  })

  it.each(['', 'NAT J', 'NAT-J', 'NAT_J'])('refuses %j', async (code) => {
    expect(await invalid(create({ code }))).toContain(
      'A class code is letters and digits, such as NATJ.',
    )
  })

  it('refuses NATALL, in any case', async () => {
    expect(await invalid(create({ code: 'natall' }))).toContain(
      "NATALL means any aircraft: leave a route's classes empty instead.",
    )
  })

  it('refuses NATNONE', async () => {
    expect(await invalid(create({ code: 'NATNONE' }))).toContain(
      'NATNONE is not a class a route can use.',
    )
  })

  it('is not shared by two classes of a facility, whatever the case, and may be by two facilities’', async () => {
    await create({ code: 'XJET' })
    expect(await invalid(create({ code: 'xjet' }))).toEqual(['Value must be unique'])
    expect(await create({ code: 'XJET', facility: 'zyy' })).toMatchObject({ facility: 'ZYY' })
  })
})

describe('an aircraft class facility', () => {
  it('is ZID’s on a new class unless the editor says otherwise', async () => {
    expect((await create({ code: 'XJET' })).facility).toBe('ZID')
  })

  it.each(['', 'ZI', 'ZIDX', '1ID', 'Z-D'])('refuses %j on a new class', async (facility) => {
    expect(await invalid(create({ code: 'XJET', facility }))).toEqual([
      'A facility is three letters or digits, such as NAT or ZID.',
    ])
  })

  // That one stored with none can still be saved is in class-and-criteria-facilities.int.spec.ts.
  it.each([null, '', ' '])('can’t be cleared, to %j, from a class that has one', async (empty) => {
    const made = await create({ code: 'XJET', facility: 'ZYY' })
    const clearing = payload.update({
      collection: 'aircraft-classes',
      id: made.id,
      data: { facility: empty },
      ...as(editor),
    })
    expect(await invalid(clearing)).toEqual([
      'A facility is three letters or digits, such as NAT or ZID.',
    ])
  })
})

describe('whether an aircraft class is defined', () => {
  it('is true for one an editor makes, and the list can be filtered on it', async () => {
    expect((await create({ code: 'XJET' })).defined).toBe(true)
    await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'XNONE', facility: 'ZYY', defined: false },
    })
    const listed = async (defined: boolean) =>
      (
        await payload.find({
          collection: 'aircraft-classes',
          where: { defined: { equals: defined } },
          ...as(editor),
        })
      ).docs.map(({ code }) => code)
    expect(await listed(false)).toEqual(['XNONE'])
    expect(await listed(true)).toEqual(['XJET'])
  })
})

describe('an aircraft class types', () => {
  it('are upper-cased and de-duplicated on save, in their first order', async () => {
    const made = await create({ code: 'XJET', types: ['b738', 'A320', 'B738', ' a320 ', 'e170'] })
    expect(made.types).toEqual(['B738', 'A320', 'E170'])
    const again = await payload.update({
      collection: 'aircraft-classes',
      id: made.id,
      data: { types: ['c172', 'C172'] },
      ...as(editor),
    })
    expect(again.types).toEqual(['C172'])
  })

  it.each([['B'], ['B7378'], ['B-38'], ['']])('refuse %j', async (type) => {
    expect(await invalid(create({ code: 'XJET', types: ['B738', type] }))).toContain(
      'Aircraft types are two to four letters or digits, such as B738.',
    )
  })

  it('sit beside carriers, upper-cased and de-duplicated the same way', async () => {
    const made = await create({ code: 'XLINE', types: ['B738'], carriers: ['qqa', 'QQB', ' QQA '] })
    expect(made).toMatchObject({ types: ['B738'], carriers: ['QQA', 'QQB'] })
  })

  it('take a carrier of one to seven letters, as the files’ schema does', async () => {
    const made = await create({ code: 'XLINE', carriers: ['Q', 'QQABCDE'] })
    expect(made.carriers).toEqual(['Q', 'QQABCDE'])
  })

  it.each([['QQABCDEF'], ['Q1A'], ['']])('refuse a carrier %j', async (carrier) => {
    expect(await invalid(create({ code: 'XLINE', carriers: ['QQA', carrier] }))).toContain(
      'Carriers are one to seven letters, such as DAL.',
    )
  })

  it('accept a class with no types', async () => {
    expect((await create({ code: 'XJET' })).types ?? []).toEqual([])
  })

  it('save and read back whole at 2,000 of them', async () => {
    const types = Array.from(
      { length: 2000 },
      (_, i) => `X${i.toString(36).toUpperCase().padStart(3, '0')}`,
    )
    const made = await create({ code: 'XBIG', types })
    const found = await payload.findByID({
      collection: 'aircraft-classes',
      id: made.id,
      ...as(editor),
    })
    expect(found.types).toEqual(types)
  })
})

describe('edited since upload', () => {
  it('starts false', async () => {
    expect((await create({ code: 'XJET' })).editedSinceUpload).toBe(false)
  })

  it.each([{ engineTypes: ['T'] }, { performance: { minSpeedTas: 210 } }])(
    'is set by an edit of %j',
    async (data) => {
      const made = await create({ code: 'XJET' })
      const saved = await payload.update({
        collection: 'aircraft-classes',
        id: made.id,
        data: data as never,
        ...as(editor),
      })
      expect(saved).toMatchObject({ ...data, editedSinceUpload: true })
    },
  )
})
