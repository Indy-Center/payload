import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/**
 * `IERRCriteria.xml` in the adaptation upload: the navigation criteria a check reports and an upload
 * writes. Driven through the two endpoints with made-up files.
 */

let payload: Payload
let editor: User
let fixture: string

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const read = (name: string) => readFile(path.join(fixtures, name), 'utf8')

beforeAll(async () => {
  payload = await testPayload()
  fixture = await read('ierrcriteria.xml')
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['routing:editor'] },
  })
})

/** Each text under its file name, as the browser sends the form. */
function form(files: Record<string, string>) {
  const data = new FormData()
  for (const [name, text] of Object.entries(files)) {
    data.append(name, new File([text], name, { type: 'text/xml' }))
  }
  return data
}

const send = (url: string, files: Record<string, string>) =>
  callEndpoint(payload, url, {
    method: 'post',
    token: null,
    user: editor,
    formData: form(files),
  })

const check = (text: string) =>
  send('/routing/adaptation-upload/check', { 'IERRCriteria.xml': text })
const upload = (text: string) => send('/routing/adaptation-upload', { 'IERRCriteria.xml': text })

async function stored() {
  const { docs } = await payload.find({
    collection: 'nav-criteria',
    sort: 'eramId',
    depth: 0,
    pagination: false,
  })
  return docs.map((doc) => ({
    eramId: doc.eramId,
    group: doc.group,
    equipmentAnyOf: doc.equipmentAnyOf ?? [],
    equipmentAllOf: doc.equipmentAllOf ?? [],
    surveillanceAnyOf: doc.surveillanceAnyOf ?? [],
    qualificationJoin: doc.qualificationJoin,
    qualifications: (doc.qualifications ?? []).map(({ navClass, phase, level, method }) => ({
      navClass,
      phase,
      level,
      method,
    })),
  }))
}

const records = (counts: Record<string, unknown>) => ({
  added: [],
  changed: [],
  unchanged: [],
  editedByHand: [],
  removed: [],
  skipped: 1,
  ...counts,
})

/** The fixture with `from` replaced, failing where it isn't there to replace. */
function changed(text: string, from: string | RegExp, to: string) {
  const result = text.replace(from, to)
  if (result === text) throw new Error(`Nothing to replace: ${from}`)
  return result
}

describe('checking and uploading IERRCriteria.xml', () => {
  it('checks without writing, then writes ZID’s criteria with their groups’ equipment', async () => {
    const checked = await check(fixture)

    expect(checked.status).toBe(200)
    expect(checked.body).toEqual({
      dryRun: true,
      files: {
        ierrcriteria: {
          release: { version: 't401a401', date: '2027-01-15' },
          records: records({ added: ['TST-DEPART', 'TST-ARRIVE', 'TST-PLAIN'] }),
        },
      },
    })
    expect(await stored()).toEqual([])
    const before = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(before.ierrcriteria?.uploadedAt ?? null).toBeNull()
    expect(before.ierrcriteria?.releaseVersion ?? null).toBeNull()

    const uploaded = await upload(fixture)

    expect(uploaded.status).toBe(200)
    expect(uploaded.body).toEqual({ ...checked.body, dryRun: false })
    expect(await stored()).toEqual([
      {
        eramId: 'TST-ARRIVE',
        group: 'Q2',
        equipmentAnyOf: ['W'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        qualificationJoin: 'any',
        qualifications: [{ navClass: 'RNV', phase: 'A', level: 1, method: 'Unspecified' }],
      },
      {
        eramId: 'TST-DEPART',
        group: 'Q1',
        equipmentAnyOf: ['G', 'I', 'R'],
        equipmentAllOf: ['D', 'F'],
        surveillanceAnyOf: ['SBL'],
        qualificationJoin: 'all',
        qualifications: [
          { navClass: 'RNV', phase: 'D', level: 1, method: 'GNSS' },
          { navClass: 'RNP', phase: 'E', level: 2, method: 'DME_DME_IRU' },
        ],
      },
      {
        eramId: 'TST-PLAIN',
        group: 'Q3',
        equipmentAnyOf: [],
        equipmentAllOf: ['S', 'G'],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
    ])
    const data = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(data.ierrcriteria).toMatchObject({
      releaseVersion: 't401a401',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
    expect(data.ierrcriteria?.uploadedAt).toEqual(expect.any(String))
  })

  it('on a second upload replaces what changed, keeps the rest and removes what is gone', async () => {
    await upload(fixture)
    const again = await upload(fixture)
    expect(again.body.files.ierrcriteria.records).toEqual(
      records({ unchanged: ['TST-DEPART', 'TST-ARRIVE', 'TST-PLAIN'] }),
    )

    // TST-DEPART's second level moves, and TST-PLAIN goes to another facility.
    const second = changed(
      changed(fixture, '<RouteNavLevel>2<', '<RouteNavLevel>4<'),
      /(TST-PLAIN<\/IERRCriteriaID>\s*<OwningFacility>)ZID/,
      '$1ZXX',
    )
    const expected = records({
      changed: ['TST-DEPART'],
      unchanged: ['TST-ARRIVE'],
      removed: ['TST-PLAIN'],
      skipped: 2,
    })

    expect((await check(second)).body.files.ierrcriteria.records).toEqual(expected)
    expect(await stored()).toHaveLength(3)

    expect((await upload(second)).body.files.ierrcriteria.records).toEqual(expected)
    const after = await stored()
    expect(after.map(({ eramId }) => eramId)).toEqual(['TST-ARRIVE', 'TST-DEPART'])
    expect(after[1].qualifications.map(({ level }) => level)).toEqual([1, 4])
  })

  it('goes in one upload with the other three files', async () => {
    const files = {
      'Airport.xml': await read('airport-first.xml'),
      'ACCriteria.xml': await read('accriteria-first.xml'),
      'IERRCriteria.xml': fixture,
      'ADAR.xml': await read('adar-first.xml'),
    }

    for (const url of ['/routing/adaptation-upload/check', '/routing/adaptation-upload']) {
      const response = await send(url, files)
      expect(response.status).toBe(200)
      expect(Object.keys(response.body.files)).toEqual([
        'airport',
        'accriteria',
        'ierrcriteria',
        'adar',
      ])
      expect(response.body.files.ierrcriteria.records.added).toHaveLength(3)
    }
    expect(await stored()).toHaveLength(3)
    expect((await payload.count({ collection: 'routes' })).totalDocs).toBe(3)
  })
})

describe('refusals of IERRCriteria.xml', () => {
  async function refused(text: string, expected: string[]) {
    for (const call of [check, upload]) {
      const response = await call(text)
      expect(response.status).toBe(400)
      expect(response.body.errors).toEqual(expected.map((message) => ({ message })))
    }
    expect(await stored()).toEqual([])
    const data = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(data.ierrcriteria?.uploadedAt ?? null).toBeNull()
  }

  const unreadable = (id: string) =>
    `Criteria ${id} has a navigation qualification the CMS can't read.`

  it('refuses another file, naming its root element', async () => {
    await refused(await read('not-accriteria.xml'), [
      "That isn't an IERRCriteria file: its root element is <Airport_Records>.",
    ])
  })

  it('refuses a file with no criteria owned by ZID', async () => {
    await refused(
      fixture.replaceAll(
        '<OwningFacility>ZID</OwningFacility>',
        '<OwningFacility>ZXX</OwningFacility>',
      ),
      ['That IERRCriteria.xml has no criteria owned by ZID. Nothing was changed.'],
    )
  })

  it('refuses a group the file doesn’t define for the facility named', async () => {
    const text = changed(
      fixture,
      '<GroupFacility>ZXX</GroupFacility>',
      '<GroupFacility>ZID</GroupFacility>',
    )
    await refused(text, [
      "Criteria TST-ARRIVE names equipment group Q2 of ZID, which that IERRCriteria.xml doesn't define.",
    ])
  })

  it('refuses a conjunction other than AND or OR, and a level that is not whole', async () => {
    const text = changed(
      changed(fixture, '<Conjunction>OR<', '<Conjunction>XOR<'),
      '<RouteNavLevel>2<',
      '<RouteNavLevel>1.5<',
    )
    await refused(text, [unreadable('TST-DEPART'), unreadable('TST-ARRIVE')])
  })
})
