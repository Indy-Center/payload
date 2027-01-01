import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_065447_class_and_criteria_facilities'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that gives aircraft classes and navigation criteria the facility that owns them, run
 * over rows from before it, and the ACCriteria.xml upload that settles the classes it can't place.
 * The test database already has the new columns, so `down` first takes them away. The codes and ids
 * are made up.
 */

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

const adapter = () => payload.db as unknown as PostgresAdapter
const args = () => ({ db: adapter().drizzle, payload, req: {} as PayloadRequest })

const classes = async () =>
  (await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })).docs.map(
    ({ code, facility, defined, label, editedSinceUpload }) => ({
      code,
      facility: facility ?? null,
      defined,
      label,
      editedSinceUpload,
    }),
  )

/** Rows as they were stored before, then the migration. */
async function migrated() {
  await migration.down(args())
  try {
    await adapter().pool.query(
      `insert into aircraft_classes (id, code, label, edited_since_upload) values
         (gen_random_uuid(), 'NATQQ', 'National', false),
         (gen_random_uuid(), 'QYLINES', 'Another center’s', false),
         (gen_random_uuid(), 'QDHAND', 'Made by hand', true)`,
    )
    await adapter().pool.query(
      `insert into nav_criteria (id, eram_id, "group") values
         (gen_random_uuid(), 'QD-ONE', 'Q1'), (gen_random_uuid(), 'QD-TWO', 'Q2')`,
    )
  } finally {
    await migration.up(args())
  }
}

beforeEach(async () => {
  await resetDatabase(payload)
  await migrated()
  editor = await payload.create({
    collection: 'users',
    data: { email: 'editor@example.com', password: 'example-password', roles: ['routing:editor'] },
  })
})

const send = async (url: string, records: string) => {
  const formData = new FormData()
  const text = `<ACCriteria_Records>${records}</ACCriteria_Records>`
  formData.append('ACCriteria.xml', new File([text], 'ACCriteria.xml', { type: 'text/xml' }))
  const answer = await callEndpoint(payload, url, {
    method: 'post',
    token: null,
    user: editor,
    formData,
  })
  expect(answer.status).toBe(200)
  return answer.body.files.accriteria.records
}

const record = (facility: string, code: string) => `
  <AircraftClassCriteria>
    <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
    <OwningFacility>${facility}</OwningFacility>
    <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
  </AircraftClassCriteria>`

describe('the migration that adds facilities', () => {
  it('makes every stored criteria ZID’s, and defined', async () => {
    const { docs } = await payload.find({ collection: 'nav-criteria', sort: 'eramId' })
    expect(docs.map(({ eramId, facility, defined, group }) => [eramId, facility, defined, group]))
      // prettier-ignore
      .toEqual([
        ['QD-ONE', 'ZID', true, 'Q1'],
        ['QD-TWO', 'ZID', true, 'Q2'],
      ])
  })

  it('makes a class whose code starts NAT national, and leaves the rest without a facility', async () => {
    expect(await classes()).toEqual([
      {
        code: 'NATQQ',
        facility: 'NAT',
        defined: true,
        label: 'National',
        editedSinceUpload: false,
      },
      {
        code: 'QDHAND',
        facility: null,
        defined: true,
        label: 'Made by hand',
        editedSinceUpload: true,
      },
      {
        code: 'QYLINES',
        facility: null,
        defined: true,
        label: 'Another center’s',
        editedSinceUpload: false,
      },
    ])
  })

  it('leaves a class with no facility one an editor can save', async () => {
    const { docs } = await payload.find({
      collection: 'aircraft-classes',
      where: { code: { equals: 'QYLINES' } },
    })
    const saved = await payload.update({
      collection: 'aircraft-classes',
      id: docs[0].id,
      data: { label: 'Renamed' },
      user: editor,
      overrideAccess: false,
    })
    expect(saved).toMatchObject({ label: 'Renamed', facility: null })
  })
})

describe('the next ACCriteria.xml', () => {
  it('matches a class with no facility on its code, and makes one it doesn’t have ZID’s', async () => {
    const file = record('NAT', 'NATQQ') + record('ZYY', 'QYLINES')
    const checked = await send('/routing/adaptation-upload/check', file)
    expect(checked).toMatchObject({
      added: [],
      changed: ['NAT NATQQ', 'ZYY QYLINES', 'ZID QDHAND'],
      editedByHand: [],
    })
    expect((await classes()).map(({ facility }) => facility)).toEqual(['NAT', null, null])

    expect(await send('/routing/adaptation-upload', file)).toEqual(checked)

    // The same three rows, no second one of any code, and the hand-made one's mark is kept.
    expect(
      (await classes()).map(({ code, facility, label, editedSinceUpload }) => [
        code,
        facility,
        label,
        editedSinceUpload,
      ]),
    ).toEqual([
      ['NATQQ', 'NAT', 'National', false],
      ['QDHAND', 'ZID', 'Made by hand', true],
      ['QYLINES', 'ZYY', 'Another center’s', false],
    ])
    expect(await send('/routing/adaptation-upload', file)).toMatchObject({
      added: [],
      changed: [],
      unchanged: ['NAT NATQQ', 'ZYY QYLINES'],
    })
  })

  it('leaves one alone where ZID already has a class of its code', async () => {
    await payload.create({ collection: 'aircraft-classes', data: { code: 'QDHAND' } })

    const report = await send('/routing/adaptation-upload', record('NAT', 'NATQQ'))

    expect(report.changed).toEqual(['NAT NATQQ', 'ZID QYLINES'])
    expect(
      (await classes())
        .filter(({ code }) => code === 'QDHAND')
        .map(({ facility }) => facility)
        .sort(),
    ).toEqual(['ZID', null])
  })
})
