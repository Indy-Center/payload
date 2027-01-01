import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Forbidden, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { FILL_DETAILS_MESSAGE, type AdaptationReport } from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { bundleOf, madeUpTables } from './nasr-bundle'
import { listOf, stubList } from './ourairports'

/**
 * What every center shares, kept by Indy Center's routing editors: those who hold ZID. ZYY is a
 * made-up center.
 */

let payload: Payload
let zid: User
let zyy: User
let none: User
let admin: User
/** The fixtures' texts, by file name. */
const texts: Record<string, string> = {}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
  for (const name of [
    'accriteria-first.xml',
    'adar-first.xml',
    'adr-first.xml',
    'airport-first.xml',
    'cdrs-first.csv',
    'ierrcriteria.xml',
  ]) {
    texts[name] = await readFile(path.join(fixtures, name), 'utf8')
  }
})

const account = (name: string, roles: User['roles'], artccs: string[] = []) =>
  payload.create({
    collection: 'users',
    data: { email: `${name}@example.com`, password: 'example-password', roles, artccs },
  })

beforeEach(async () => {
  stubList(listOf([]))
  await resetDatabase(payload)
  zid = await account('zid', ['routing:editor'], ['ZID'])
  zyy = await account('zyy', ['routing:editor'], ['ZYY'])
  none = await account('none', ['routing:editor'])
  admin = await account('admin', ['cms:admin'])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const CHECK = '/routing/adaptation-upload/check'
const UPLOAD = '/routing/adaptation-upload'

/** The text of each file sent, or the NASR bundle's bytes, under its field's name. */
type Sent = Record<string, string | Uint8Array<ArrayBuffer>>

const send = (url: string, user: User, sent: Sent) => {
  const formData = new FormData()
  for (const [name, content] of Object.entries(sent)) {
    formData.append(name, new File([content], name))
  }
  return callEndpoint(payload, url, { method: 'post', token: null, user, formData })
}

const SHARED: [name: string, content: () => Sent[string]][] = [
  ['Airport.xml', () => texts['airport-first.xml']],
  ['ACCriteria.xml', () => texts['accriteria-first.xml']],
  ['IERRCriteria.xml', () => texts['ierrcriteria.xml']],
  ['NASR CSV bundle (.zip)', () => bundleOf(madeUpTables())],
  ['codedswap_db.csv', () => texts['cdrs-first.csv']],
]

/** How many records each collection an upload fills holds. */
const stored = async () => {
  const counts: Record<string, number> = {}
  for (const collection of [
    'airports',
    'aircraft-classes',
    'nav-criteria',
    'adars',
    'adrs',
    'cdrs',
    'fixes',
    'airways',
    'departure-procedures',
    'arrival-procedures',
  ] as const) {
    counts[collection] = (await payload.count({ collection })).totalDocs
  }
  return counts
}

describe('uploading a file every center shares', () => {
  it.each(SHARED)('refuses %s from anyone who does not hold ZID', async (name, content) => {
    const before = await stored()

    for (const user of [zyy, none]) {
      for (const url of [CHECK, UPLOAD]) {
        const answer = await send(url, user, { [name]: content() })
        expect(answer.status).toBe(403)
        expect(answer.body).toEqual({
          errors: [{ message: `Only Indy Center's routing editors upload ${name}.` }],
        })
      }
    }
    expect(await stored()).toEqual(before)
  })

  it.each(SHARED)('takes %s from a holder of ZID and the CMS admin', async (name, content) => {
    for (const user of [zid, admin]) {
      for (const url of [CHECK, UPLOAD]) {
        expect((await send(url, user, { [name]: content() })).status).toBe(200)
      }
    }
  })

  it('names every shared file sent, and writes nothing of the others', async () => {
    const before = await stored()

    const answer = await send(UPLOAD, zyy, {
      'ADAR.xml': texts['adar-first.xml'],
      'codedswap_db.csv': texts['cdrs-first.csv'],
      'IERRCriteria.xml': texts['ierrcriteria.xml'],
      'Airport.xml': texts['airport-first.xml'],
    })

    expect(answer.status).toBe(403)
    expect(answer.body).toEqual({
      errors: [
        {
          message:
            "Only Indy Center's routing editors upload Airport.xml, IERRCriteria.xml and codedswap_db.csv.",
        },
      ],
    })
    expect(await stored()).toEqual(before)
  })

  it('refuses before the file is read', async () => {
    const answer = await send(CHECK, zyy, { 'Airport.xml': texts['accriteria-first.xml'] })

    expect(answer.body).toEqual({
      errors: [{ message: "Only Indy Center's routing editors upload Airport.xml." }],
    })
  })
})

it('lets an editor of another center upload routes and ADRs, making what they name', async () => {
  const theirs = (name: string) => texts[name].replace(/(SITE ID\s*: )ZID/, '$1ZYY')
  const answer = await send(UPLOAD, zyy, {
    'ADAR.xml': theirs('adar-first.xml'),
    'ADR.xml': theirs('adr-first.xml'),
  })

  expect(answer.status).toBe(200)
  const { adar } = (answer.body as AdaptationReport).files
  expect(adar?.airportsCreated).toContain('KDAY')
  const airports = await payload.find({
    collection: 'airports',
    where: { icao: { equals: 'KDAY' } },
  })
  expect(airports.totalDocs).toBe(1)
  for (const collection of ['aircraft-classes', 'nav-criteria'] as const) {
    const { docs } = await payload.find({ collection, pagination: false })
    expect(docs.length, collection).toBeGreaterThan(0)
    expect(docs.every(({ defined }) => defined === false)).toBe(true)
  }
})

const as = (user: User) => ({ user, overrideAccess: false, depth: 0 }) as const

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

/** Everyone refused a hand edit, among them an account that holds ZID and is no routing editor. */
const refused = async () => [zyy, none, await account('holder', [], ['ZID'])]

describe('editing aircraft classes', () => {
  const collection = 'aircraft-classes'
  const classes = async () =>
    (await payload.find({ collection, sort: 'code', depth: 0 })).docs.map(({ code, label }) => [
      code,
      label,
    ])
  let id: string

  beforeEach(async () => {
    id = (await payload.create({ collection, data: { code: 'XJET', label: 'Jets' } })).id
    await payload.create({ collection, data: { code: 'XPRP', facility: 'ZYY', label: 'Props' } })
  })

  const all = { id: { exists: true } }
  const data = { label: 'Renamed' }

  it.each<[string, (user: User) => Promise<unknown>]>([
    [
      'making one',
      (user) =>
        payload.create({ collection, data: { code: 'XNEW', facility: 'ZYY' }, ...as(user) }),
    ],
    [
      'duplicating one',
      (user) => payload.duplicate({ collection, id, data: { code: 'XNEW' }, ...as(user) }),
    ],
    ['changing one', (user) => payload.update({ collection, id, data, ...as(user) })],
    ['changing several', (user) => payload.update({ collection, where: all, data, ...as(user) })],
    ['deleting one', (user) => payload.delete({ collection, id, ...as(user) })],
    ['deleting several', (user) => payload.delete({ collection, where: all, ...as(user) })],
  ])("refuses anyone but ZID's editors %s", async (_name, attempt) => {
    for (const user of await refused()) expect(await forbidden(attempt(user))).toBe(NOT_ALLOWED)
    expect(await classes()).toEqual([
      ['XJET', 'Jets'],
      ['XPRP', 'Props'],
    ])
  })

  it('is open to a holder of ZID and the CMS admin', async () => {
    for (const user of [zid, admin]) {
      const made = await payload.create({ collection, data: { code: 'XNEW' }, ...as(user) })
      await payload.update({ collection, id: made.id, data, ...as(user) })
      expect(await classes()).toContainEqual(['XNEW', 'Renamed'])
      await payload.delete({ collection, id: made.id, ...as(user) })
      expect(await classes()).toHaveLength(2)
    }
  })
})

describe('editing airports', () => {
  const collection = 'airports'
  const airports = async () =>
    (await payload.find({ collection, sort: 'code', depth: 0 })).docs.map(({ code, name }) => [
      code,
      name,
    ])
  let id: string
  let other: string

  const CID = '9000001'

  beforeEach(async () => {
    const make = async (icao: string, editors: string[]) =>
      (await payload.create({ collection, data: { icao, name: 'Example Field', editors } })).id
    id = await make('KXXA', [CID])
    other = await make('KXXB', [])
  })

  const all = { id: { exists: true } }
  const data = { name: 'Renamed Field' }

  it.each<[string, (user: User) => Promise<unknown>]>([
    [
      'making one',
      (user) => payload.create({ collection, data: { icao: 'KXXC', artcc: 'ZYY' }, ...as(user) }),
    ],
    [
      'duplicating one',
      (user) => payload.duplicate({ collection, id, data: { icao: 'KXXC' }, ...as(user) }),
    ],
    ['changing one', (user) => payload.update({ collection, id, data, ...as(user) })],
    ['changing several', (user) => payload.update({ collection, where: all, data, ...as(user) })],
    ['deleting one', (user) => payload.delete({ collection, id, ...as(user) })],
    ['deleting several', (user) => payload.delete({ collection, where: all, ...as(user) })],
  ])("refuses anyone but ZID's editors %s", async (_name, attempt) => {
    for (const user of await refused()) expect(await forbidden(attempt(user))).toBe(NOT_ALLOWED)
    expect(await airports()).toEqual([
      ['KXXA', 'Example Field'],
      ['KXXB', 'Example Field'],
    ])
  })

  it('is open to a holder of ZID and the CMS admin', async () => {
    for (const user of [zid, admin]) {
      const made = await payload.create({ collection, data: { icao: 'KXXC' }, ...as(user) })
      await payload.update({ collection, id: made.id, data, ...as(user) })
      expect(await airports()).toContainEqual(['KXXC', 'Renamed Field'])
      await payload.delete({ collection, id: made.id, ...as(user) })
      expect(await airports()).toHaveLength(2)
    }
  })

  it("leaves an airports editor who is also another center's their own fields", async () => {
    const both = await account('both', ['routing:editor', 'airports:editor'], ['ZYY'])
    const sent = { city: 'Exampleton', name: 'Renamed Field' }
    await payload.update({ collection, id, data: sent, ...as(both) })
    expect(await payload.findByID({ collection, id })).toMatchObject({
      city: 'Exampleton',
      name: 'Example Field',
    })
    expect(
      await forbidden(payload.create({ collection, data: { icao: 'KXXC' }, ...as(both) })),
    ).toBe(NOT_ALLOWED)
    expect(await forbidden(payload.delete({ collection, id, ...as(both) }))).toBe(NOT_ALLOWED)
  })

  it("leaves another center's editor the pilot fields of the airports that name them", async () => {
    const named = await payload.update({ collection: 'users', id: zyy.id, data: { cid: CID } })
    const sent = { city: 'Exampleton', name: 'Renamed Field' }
    expect(
      await forbidden(payload.update({ collection, id: other, data: sent, ...as(named) })),
    ).toBe(NOT_ALLOWED)

    await payload.update({ collection, where: all, data: sent, ...as(named) })
    const { docs } = await payload.find({ collection, sort: 'code' })
    expect(docs).toMatchObject([
      { code: 'KXXA', city: 'Exampleton', name: 'Example Field' },
      { code: 'KXXB', city: null, name: 'Example Field' },
    ])
  })
})

it('lets every routing editor read airports, classes and criteria', async () => {
  await payload.create({ collection: 'airports', data: { icao: 'KXXA' } })
  await payload.create({ collection: 'aircraft-classes', data: { code: 'XJET' } })
  await payload.create({ collection: 'nav-criteria', data: { facility: 'ZID', eramId: 'QD-ONE' } })

  for (const user of [zyy, none, zid]) {
    for (const collection of ['airports', 'aircraft-classes', 'nav-criteria'] as const) {
      const { docs } = await payload.find({ collection, ...as(user) })
      expect(docs, collection).toHaveLength(1)
      const read = await payload.findByID({ collection, id: docs[0].id, ...as(user) })
      expect(read.id).toBe(docs[0].id)
    }
  }
})

describe("filling airports' missing details", () => {
  it('refuses anyone who does not hold ZID', async () => {
    for (const user of [zyy, none]) {
      const answer = await send('/routing/airports/fill-details', user, {})
      expect(answer.status).toBe(403)
      expect(answer.body).toEqual({ errors: [{ message: FILL_DETAILS_MESSAGE }] })
    }
  })

  it('is open to a holder of ZID and the CMS admin', async () => {
    for (const user of [zid, admin]) {
      expect((await send('/routing/airports/fill-details', user, {})).status).toBe(200)
    }
  })
})
