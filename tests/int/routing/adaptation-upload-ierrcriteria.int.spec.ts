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
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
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
    sort: ['eramId', 'facility'],
    depth: 0,
    pagination: false,
  })
  return docs.map((doc) => ({
    facility: doc.facility,
    eramId: doc.eramId,
    defined: doc.defined,
    group: doc.group,
    groupFacility: doc.groupFacility,
    equipmentAnyOf: doc.equipmentAnyOf ?? [],
    equipmentAllOf: doc.equipmentAllOf ?? [],
    surveillanceAnyOf: doc.surveillanceAnyOf ?? [],
    surveillanceList: doc.surveillanceList ?? null,
    advancedNavCapabilityList: doc.advancedNavCapabilityList ?? [],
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
  skipped: 0,
  ...counts,
})

/** The fixture with `from` replaced, failing where it isn't there to replace. */
function changed(text: string, from: string | RegExp, to: string) {
  const result = text.replace(from, to)
  if (result === text) throw new Error(`Nothing to replace: ${from}`)
  return result
}

describe('checking and uploading IERRCriteria.xml', () => {
  it('checks without writing, then writes every criteria with its group’s equipment', async () => {
    const checked = await check(fixture)

    expect(checked.status).toBe(200)
    expect(checked.body).toEqual({
      dryRun: true,
      files: {
        ierrcriteria: {
          release: { version: 't401a401', date: '2027-01-15' },
          records: records({
            added: ['ZID TST-DEPART', 'ZID TST-ARRIVE', 'ZID TST-PLAIN', 'ZXX TST-ELSEWHERE'],
          }),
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
        facility: 'ZID',
        eramId: 'TST-ARRIVE',
        defined: true,
        group: 'Q2',
        groupFacility: 'ZXX',
        equipmentAnyOf: ['W'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        surveillanceList: null,
        advancedNavCapabilityList: [],
        qualificationJoin: 'any',
        qualifications: [{ navClass: 'RNV', phase: 'A', level: 1, method: 'Unspecified' }],
      },
      {
        facility: 'ZID',
        eramId: 'TST-DEPART',
        defined: true,
        group: 'Q1',
        groupFacility: 'ZID',
        equipmentAnyOf: ['G', 'I', 'R'],
        equipmentAllOf: ['D', 'F'],
        surveillanceAnyOf: ['SBL'],
        surveillanceList: 'SBL',
        advancedNavCapabilityList: ['Q7', 'Q4'],
        qualificationJoin: 'all',
        qualifications: [
          { navClass: 'RNV', phase: 'D', level: 1, method: 'GNSS' },
          { navClass: 'RNP', phase: 'E', level: 2, method: 'DME_DME_IRU' },
        ],
      },
      {
        facility: 'ZXX',
        eramId: 'TST-ELSEWHERE',
        defined: true,
        // The group of that id its own facility has, not ZID's.
        group: 'Q1',
        groupFacility: 'ZXX',
        equipmentAnyOf: ['Y', 'Z'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        surveillanceList: null,
        advancedNavCapabilityList: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
      {
        facility: 'ZID',
        eramId: 'TST-PLAIN',
        defined: true,
        group: 'Q3',
        groupFacility: 'ZID',
        equipmentAnyOf: [],
        equipmentAllOf: ['S', 'G'],
        surveillanceAnyOf: [],
        surveillanceList: null,
        advancedNavCapabilityList: [],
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
      records({
        unchanged: ['ZID TST-DEPART', 'ZID TST-ARRIVE', 'ZID TST-PLAIN', 'ZXX TST-ELSEWHERE'],
      }),
    )

    // TST-DEPART's second level moves, and TST-PLAIN goes to another facility: another criteria.
    const second = changed(
      changed(fixture, '<RouteNavLevel>2<', '<RouteNavLevel>4<'),
      /(TST-PLAIN<\/IERRCriteriaID>\s*<OwningFacility>)ZID/,
      '$1ZXX',
    )
    const expected = records({
      added: ['ZXX TST-PLAIN'],
      changed: ['ZID TST-DEPART'],
      unchanged: ['ZID TST-ARRIVE', 'ZXX TST-ELSEWHERE'],
      removed: ['ZID TST-PLAIN'],
    })

    expect((await check(second)).body.files.ierrcriteria.records).toEqual(expected)
    expect((await stored()).map(({ facility }) => facility)).toEqual(['ZID', 'ZID', 'ZXX', 'ZID'])

    expect((await upload(second)).body.files.ierrcriteria.records).toEqual(expected)
    const after = await stored()
    expect(after.map(({ facility, eramId }) => `${facility} ${eramId}`)).toEqual([
      'ZID TST-ARRIVE',
      'ZID TST-DEPART',
      'ZXX TST-ELSEWHERE',
      'ZXX TST-PLAIN',
    ])
    expect(after[1].qualifications.map(({ level }) => level)).toEqual([1, 4])
  })

  it.each([
    ['groupFacility', { groupFacility: null }],
    ['surveillanceList', { surveillanceList: null }],
    ['advancedNavCapabilityList', { advancedNavCapabilityList: [] }],
  ])('fills in %s on one stored before the CMS kept it', async (_, lacking) => {
    await upload(fixture)
    const filled = await stored()
    const [{ id }] = (
      await payload.find({
        collection: 'nav-criteria',
        where: { eramId: { equals: 'TST-DEPART' } },
      })
    ).docs
    await payload.update({ collection: 'nav-criteria', id, data: lacking })
    expect(await stored()).not.toEqual(filled)

    expect((await upload(fixture)).body.files.ierrcriteria.records.changed).toEqual([
      'ZID TST-DEPART',
    ])
    expect(await stored()).toEqual(filled)
  })

  it('loads two facilities’ criteria of one id, each with its own contents', async () => {
    const text = changed(fixture, '>TST-ELSEWHERE<', '>TST-DEPART<')

    expect((await upload(text)).body.files.ierrcriteria.records.added).toEqual([
      'ZID TST-DEPART',
      'ZID TST-ARRIVE',
      'ZID TST-PLAIN',
      'ZXX TST-DEPART',
    ])
    expect(
      (await stored())
        .filter(({ eramId }) => eramId === 'TST-DEPART')
        .map(({ facility, equipmentAnyOf }) => [facility, equipmentAnyOf]),
    ).toEqual([
      ['ZID', ['G', 'I', 'R']],
      ['ZXX', ['Y', 'Z']],
    ])
  })

  it('keeps the last of a criteria the file repeats, in a check and an upload alike', async () => {
    // TST-PLAIN again, of the same facility, needing another group's equipment.
    const text = changed(
      fixture,
      '<IERRGroups>',
      `<IERRCriteriaRec>
        <IERRCriteriaID>TST-PLAIN</IERRCriteriaID><OwningFacility>ZID</OwningFacility>
        <GroupID>Q2</GroupID><GroupFacility>ZXX</GroupFacility>
      </IERRCriteriaRec>
      <IERRGroups>`,
    )
    const expected = records({
      added: ['ZID TST-DEPART', 'ZID TST-ARRIVE', 'ZID TST-PLAIN', 'ZXX TST-ELSEWHERE'],
      skipped: 1,
    })

    expect((await check(text)).body.files?.ierrcriteria.records).toEqual(expected)
    expect((await upload(text)).body.files?.ierrcriteria.records).toEqual(expected)
    const plain = (await stored()).filter(({ eramId }) => eramId === 'TST-PLAIN')
    expect(plain.map(({ facility, group }) => [facility, group])).toEqual([['ZID', 'Q2']])

    // Sent again it changes nothing.
    expect((await upload(text)).body.files?.ierrcriteria.records).toMatchObject({
      added: [],
      changed: [],
    })
  })

  it('stores a level in hundredths of a mile and an id as the file writes it', async () => {
    const text = changed(
      changed(fixture, '<RouteNavLevel>2<', '<RouteNavLevel>0.25<'),
      '>TST-PLAIN<',
      '>tst Plain 2<',
    )

    expect((await upload(text)).status).toBe(200)
    const after = await stored()
    expect(
      after.find(({ eramId }) => eramId === 'TST-DEPART')!.qualifications.map(({ level }) => level),
    ).toEqual([1, 0.25])
    expect(after.map(({ eramId }) => eramId)).toContain('tst Plain 2')
  })

  it('keeps, as not defined, one the file no longer has that a route or an ADR names', async () => {
    const first = changed(
      changed(fixture, '>TST-DEPART<', '>RNAV-DEPARTURE<'),
      '>TST-ARRIVE<',
      '>POINT-TO-POINT<',
    )
    await upload(first)
    const idOf = async (eramId: string) =>
      (await payload.find({ collection: 'nav-criteria', where: { eramId: { equals: eramId } } }))
        .docs[0]!.id
    const airport = (await payload.create({ collection: 'airports', data: { icao: 'KCMH' } })).id
    // One named by a manual route, which no upload rewrites, and one by an ADR.
    await payload.create({
      collection: 'adars',
      data: {
        artcc: 'ZID',
        routeString: '..QQAAA.',
        departures: [airport],
        arrivals: [airport],
        order: 1,
        navRequirements: [{ criteria: await idOf('RNAV-DEPARTURE') }],
      } as never,
    })
    await payload.create({
      collection: 'adrs',
      data: {
        artcc: 'ZID',
        adrId: 'QDDEP1',
        airports: [airport],
        lowerAltitude: 0,
        upperAltitude: 99900,
        order: 1,
        navRequirements: [{ criteria: await idOf('POINT-TO-POINT') }],
      } as never,
    })
    const kept = async () => (await stored()).filter(({ eramId }) => /^(RNAV|POINT)/.test(eramId))
    const before = await kept()
    expect(before).toHaveLength(2)

    // The fixture as it is has neither; nor TST-PLAIN here, which nothing names.
    const without = changed(fixture, '>TST-PLAIN<', '>TST-OTHER<')
    const expected = records({
      added: ['ZID TST-DEPART', 'ZID TST-ARRIVE', 'ZID TST-OTHER'],
      changed: ['ZID POINT-TO-POINT', 'ZID RNAV-DEPARTURE'],
      unchanged: ['ZXX TST-ELSEWHERE'],
      removed: ['ZID TST-PLAIN'],
    })
    const notes = [
      'Record ..QQAAA. names criteria ZID RNAV-DEPARTURE, which no uploaded IERRCriteria.xml defines.',
      'Record QDDEP1 names criteria ZID POINT-TO-POINT, which no uploaded IERRCriteria.xml defines.',
    ]
    expect((await check(without)).body.files.ierrcriteria).toMatchObject({
      records: expected,
      notes,
    })
    expect(await kept()).toEqual(before)
    expect((await upload(without)).body.files.ierrcriteria).toMatchObject({
      records: expected,
      notes,
    })
    expect(await kept()).toEqual(before.map((each) => ({ ...each, defined: false })))
    const again = (await upload(without)).body.files.ierrcriteria
    expect(again.records.changed).toEqual([])
    expect(again.notes).toEqual(notes)

    // A file that has them again defines them again.
    const defining = (await upload(first)).body.files.ierrcriteria
    expect(defining.records.changed).toEqual(['ZID RNAV-DEPARTURE', 'ZID POINT-TO-POINT'])
    expect(defining.notes).toBeUndefined()
    expect(await kept()).toEqual(before)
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
      expect(response.body.files.ierrcriteria.records.added).toHaveLength(4)
    }
    // The file's four, and the two of ZXX's that the routes name and it doesn't have.
    const after = await stored()
    expect(after.filter(({ defined }) => defined)).toHaveLength(4)
    expect(
      after.filter(({ defined }) => !defined).map(({ facility, eramId }) => [facility, eramId]),
    ).toEqual([
      ['ZXX', 'POINT-TO-POINT'],
      ['ZXX', 'RNAV-DEPARTURE'],
    ])
    expect((await payload.count({ collection: 'adars' })).totalDocs).toBe(3)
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

  it('refuses a file with no criteria in it', async () => {
    await refused(fixture.replace(/<IERRCriteriaRec>[^]*<\/IERRCriteriaRec>/, ''), [
      'That IERRCriteria.xml has no records. Nothing was changed.',
    ])
  })

  it('refuses a group the file doesn’t define for the facility named', async () => {
    const text = changed(
      fixture,
      '<GroupFacility>ZXX</GroupFacility>',
      '<GroupFacility>ZID</GroupFacility>',
    )
    await refused(text, [
      "Criteria ZID TST-ARRIVE names equipment group Q2 of ZID, which that IERRCriteria.xml doesn't define.",
    ])
  })

  it('refuses a conjunction other than AND or OR, and a level that is not a number', async () => {
    const text = changed(
      changed(fixture, '<Conjunction>OR<', '<Conjunction>XOR<'),
      '<RouteNavLevel>2<',
      '<RouteNavLevel>two<',
    )
    await refused(text, [unreadable('ZID TST-DEPART'), unreadable('ZID TST-ARRIVE')])
  })
})
