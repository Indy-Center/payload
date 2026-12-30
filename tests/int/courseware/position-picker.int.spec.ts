import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Position, User } from '@/payload-types'
import { atctrainerScenario, callEndpoint, position, resetDatabase, testPayload } from './helpers'

/**
 * A scenario's student and teacher position pickers (decision 0060), driven through the endpoint
 * the picker reads, as a signed-in course author.
 */

let payload: Payload
let author: User
let falmouth: Position
let tower: Position

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  author = await payload.create({
    collection: 'users',
    data: { email: 'author@example.com', password: 'example-password', cid: '1000001' },
  })
  falmouth = await position(payload, 'XYZ_83_CTR', { name: 'Exampleton 83', shortName: 'EXA 83' })
  tower = await position(payload, 'ABC_TWR', { name: 'Local Control' })
  // vNAS no longer lists it.
  await position(payload, 'DEF_TWR', { name: 'Local Control', retired: true })
})

/** The picker's options, as `label` strings, for this query. */
async function pick(query: Record<string, string> = {}, user: User | null = author) {
  const { status, body } = await callEndpoint(
    payload,
    `/courseware/position-options?${new URLSearchParams(query)}`,
    { token: null, user: user ?? undefined },
  )
  return { status, body, labels: body.options?.map((option: { label: string }) => option.label) }
}

describe('the scenario position picker', () => {
  it('shows a position by short name and name, or by callsign and name, without retired ones', async () => {
    const { status, labels } = await pick()

    expect(status).toBe(200)
    expect(labels).toEqual(['ABC_TWR · Local Control', 'EXA 83 · Exampleton 83'])
  })

  it('finds a position by its short name, name or callsign, in any case', async () => {
    expect((await pick({ search: 'exa 83' })).labels).toEqual(['EXA 83 · Exampleton 83'])
    expect((await pick({ search: 'Exampleton' })).labels).toEqual(['EXA 83 · Exampleton 83'])
    expect((await pick({ search: 'xyz_83' })).labels).toEqual(['EXA 83 · Exampleton 83'])
    expect((await pick({ search: 'local' })).labels).toEqual(['ABC_TWR · Local Control'])
    expect((await pick({ search: 'nowhere' })).labels).toEqual([])
  })

  it('labels and finds a position by the short name served, an override included', async () => {
    await position(payload, 'GHI_APP', { name: 'Approach', override: 'GHI AR' })

    expect((await pick()).labels).toContain('GHI AR · Approach')
    expect((await pick({ search: 'ghi ar' })).labels).toEqual(['GHI AR · Approach'])
  })

  it('offers a retired position only in the slot that names it', async () => {
    const course = await payload.create({
      collection: 'courses',
      data: { code: 'X-TWR', title: 'Example Tower', authors: [author.cid!] },
    })
    const setup = { name: 'Busy afternoon', studentPosition: tower.id }
    const scenario = await payload.create({
      collection: 'scenarios',
      data: {
        course: course.id,
        atctrainerScenario: (await atctrainerScenario(payload, setup)).id,
        ...setup,
        teacherPosition: falmouth.id,
      },
    })
    await payload.update({ collection: 'positions', id: tower.id, data: { retired: true } })

    const student = await pick({ scenario: scenario.id, slot: 'studentPosition' })
    expect(student.labels).toEqual(['ABC_TWR · Local Control', 'EXA 83 · Exampleton 83'])
    // Not in the other slot, nor for a scenario that doesn't name it.
    const teacher = await pick({ scenario: scenario.id, slot: 'teacherPosition' })
    expect(teacher.labels).toEqual(['EXA 83 · Exampleton 83'])
    expect((await pick({ scenario: scenario.id })).labels).toEqual(['EXA 83 · Exampleton 83'])
    expect((await pick({ slot: 'studentPosition' })).labels).toEqual(['EXA 83 · Exampleton 83'])
  })

  it('labels the chosen position whatever the search', async () => {
    const { body } = await pick({ search: 'local', current: falmouth.id })

    expect(body.selected).toEqual({ id: falmouth.id, label: 'EXA 83 · Exampleton 83' })
    expect(body.options).toEqual([{ id: tower.id, label: 'ABC_TWR · Local Control' }])
  })

  it('refuses a request from no one signed in', async () => {
    const { status, body } = await pick({}, null)

    expect(status).toBe(401)
    expect(body).not.toHaveProperty('options')
  })
})
