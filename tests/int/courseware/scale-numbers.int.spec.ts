import { ValidationError, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GradingScale, User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from './helpers'

let payload: Payload
let admin: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  admin = await payload.create({
    collection: 'users',
    data: {
      email: 'admin@example.com',
      password: 'example-password',
      cid: '1000007',
      roles: ['training:admin'],
    },
  })
})

const as = () => ({ user: admin, overrideAccess: false })

const OUT_OF_ORDER = "Each point's number must be a whole number, higher than the one before it."
const LOCKED =
  "A published course version uses this scale, so a point's number can't change once set."

type Numbers = (number | null)[]

const LABELS = ['Below', 'At', 'Above']

function makeScale(numbers: Numbers = [null, null, null]) {
  return payload.create({
    collection: 'grading-scales',
    data: {
      name: 'Example scale',
      points: LABELS.map((label, index) => ({
        label,
        description: `${label} the standard`,
        number: numbers[index],
      })),
    },
    ...as(),
  })
}

/** Saves the scale's points with these numbers, each point keeping its id and wording. */
function renumber(scale: GradingScale, numbers: Numbers) {
  return payload.update({
    collection: 'grading-scales',
    id: scale.id,
    data: { points: scale.points.map((point, index) => ({ ...point, number: numbers[index] })) },
    ...as(),
  })
}

async function refusedAt(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof ValidationError)
      return error.data.errors.map(({ path, message }) => ({ path, message }))
    throw error
  }
  throw new Error('Expected the save to be refused')
}

/** A made-up course with a draft edition on the scale that passes every other publishing check. */
async function draftOn(scale: GradingScale) {
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-APP', title: 'Example Approach' },
  })
  const version = await payload.create({
    collection: 'course-versions',
    data: {
      course: course.id,
      number: 1,
      status: 'draft',
      gradingScale: scale.id,
      defaultMinimum: 2,
    },
  })
  const task = await payload.create({ collection: 'tasks', data: { name: 'Vectors' } })
  const plan = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-APP-1',
      title: 'Vectors',
      locations: ['classroom'],
      tasks: [{ task: task.id }],
    },
  })
  await payload.update({
    collection: 'course-versions',
    id: version.id,
    data: { modules: [{ title: 'Radar', lessonPlans: [plan.id] }] },
  })
  return { course, version, plan }
}

function publish(id: string) {
  return payload.update({
    collection: 'course-versions',
    id,
    data: { status: 'published' },
    ...as(),
  })
}

describe('a grading scale point’s number', () => {
  it('is saved in rising order, and a point may have none', async () => {
    const empty = await makeScale()
    expect(empty.points.map((point) => point.number ?? null)).toEqual([null, null, null])

    expect((await renumber(empty, [0, 2, 5])).points.map((point) => point.number)).toEqual([
      0, 2, 5,
    ])
    // Points with no number are skipped in the order check.
    expect((await renumber(empty, [3, null, 4])).points.map((p) => p.number ?? null)).toEqual([
      3,
      null,
      4,
    ])
  })

  it('is refused out of order, repeated, below 0 or not whole', async () => {
    const scale = await makeScale()
    for (const numbers of [
      [2, 1, 3],
      [1, 1, 2],
      [1, null, 1],
      [-1, 0, 1],
      [0, 1.5, 2],
    ]) {
      expect(await refusedAt(renumber(scale, numbers))).toEqual([
        { path: 'points', message: OUT_OF_ORDER },
      ])
    }
    await expect(makeScale([2, 1, 3])).rejects.toThrow(ValidationError)
  })
})

describe('publishing an edition', () => {
  it('needs a number on every point of its scale', async () => {
    const scale = await makeScale([1, null, 3])
    const { version } = await draftOn(scale)

    expect(await refusedAt(publish(version.id))).toEqual([
      { path: 'status', message: 'Example scale has points with no number.' },
    ])

    await renumber(scale, [1, 2, 3])
    expect((await publish(version.id)).status).toBe('published')
  })

  it('leaves an edition already published alone', async () => {
    const scale = await makeScale()
    const { version } = await draftOn(scale)
    // Published before numbers existed: below the API, as the migration leaves such an edition.
    await payload.db.updateOne({
      collection: 'course-versions',
      id: version.id,
      data: { status: 'published' },
    })

    const saved = await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { description: 'Reworded' },
      ...as(),
    })
    expect(saved).toMatchObject({ status: 'published', description: 'Reworded' })
  })
})

describe('a scale a published edition uses', () => {
  async function publishedScale(numbers: Numbers) {
    const scale = await makeScale([1, 2, 3])
    const { version } = await draftOn(scale)
    await publish(version.id)
    // Put back the numbers the test starts from, below the lock.
    await payload.db.updateOne({
      collection: 'grading-scales',
      id: scale.id,
      data: { points: scale.points.map((point, index) => ({ ...point, number: numbers[index] })) },
    })
    return payload.findByID({ collection: 'grading-scales', id: scale.id, depth: 0 })
  }

  it('takes a number on a point that has none', async () => {
    const scale = await publishedScale([1, null, 3])
    const saved = await renumber(scale, [1, 2, 3])
    expect(saved.points.map((point) => point.number)).toEqual([1, 2, 3])
  })

  it('refuses a set number changed or cleared', async () => {
    const scale = await publishedScale([1, 2, 3])
    for (const numbers of [
      [1, 2, 4],
      [1, null, 3],
    ]) {
      expect(await refusedAt(renumber(scale, numbers))).toEqual([
        { path: 'points', message: LOCKED },
      ])
    }
  })

  it('says only that, when the change is out of order too', async () => {
    const scale = await publishedScale([1, 2, 3])
    expect(await refusedAt(renumber(scale, [1, 5, 3]))).toEqual([
      { path: 'points', message: LOCKED },
    ])
  })

  it('still checks the order of a number filled in', async () => {
    const scale = await publishedScale([1, null, 3])
    expect(await refusedAt(renumber(scale, [1, 4, 3]))).toEqual([
      { path: 'points', message: OUT_OF_ORDER },
    ])
  })

  it('keeps its labels and descriptions editable', async () => {
    const scale = await publishedScale([1, 2, 3])
    const saved = await payload.update({
      collection: 'grading-scales',
      id: scale.id,
      data: {
        points: scale.points.map((point) => ({
          ...point,
          label: `${point.label}, reworded`,
          description: 'Reworded',
        })),
      },
      ...as(),
    })
    expect(saved.points.map(({ label, number }) => ({ label, number }))).toEqual([
      { label: 'Below, reworded', number: 1 },
      { label: 'At, reworded', number: 2 },
      { label: 'Above, reworded', number: 3 },
    ])
  })
})

describe('the course-version document', () => {
  async function served(numbers: Numbers) {
    const scale = await makeScale(numbers)
    const { plan } = await draftOn(scale)
    await payload.update({ collection: 'lesson-plans', id: plan.id, data: { minimum: 3 } })
    const { status, body } = await callEndpoint(payload, '/courseware/courses/X-APP/draft')
    expect(status).toBe(200)
    return body
  }

  it('serves each point’s number on the scale, the default minimum and each minimum', async () => {
    const body = await served([0, 1, 4])
    expect(body.scale.points).toEqual([
      { position: 1, label: 'Below', description: 'Below the standard', number: 0 },
      { position: 2, label: 'At', description: 'At the standard', number: 1 },
      { position: 3, label: 'Above', description: 'Above the standard', number: 4 },
    ])
    expect(body.defaultMinimum).toEqual({
      position: 2,
      label: 'At',
      description: 'At the standard',
      number: 1,
    })
    expect(body.modules[0].lessonPlans[0].minimum).toEqual({
      position: 3,
      label: 'Above',
      description: 'Above the standard',
      number: 4,
    })
  })

  it('serves null for a point with no number', async () => {
    const body = await served([null, 1, null])
    expect(body.scale.points.map((point: { number: unknown }) => point.number)).toEqual([
      null,
      1,
      null,
    ])
    expect(body.defaultMinimum.number).toBe(1)
    expect(body.modules[0].lessonPlans[0].minimum.number).toBeNull()
  })
})
