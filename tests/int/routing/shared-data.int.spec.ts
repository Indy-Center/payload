import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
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
  const answer = await send(UPLOAD, zyy, {
    'ADAR.xml': texts['adar-first.xml'],
    'ADR.xml': texts['adr-first.xml'],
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
