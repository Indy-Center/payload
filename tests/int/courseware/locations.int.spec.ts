import { ValidationError, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from './helpers'

let payload: Payload
let admin: User
let author: User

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
  author = await payload.create({
    collection: 'users',
    data: { email: 'author@example.com', password: 'example-password', cid: '1000001' },
  })
})

const as = (user: User) => ({ user, overrideAccess: false })

const PLAN_STRUCTURE =
  'This lesson plan is in a published edition, so changing its tasks, their order, whether each is required, its minimum, where it can be taught, the scenarios it offers or its edition is a structural change, which needs the Training Admin or a lead. Its wording and teacher notes can still change.'

async function faultsOf(promise: Promise<unknown>): Promise<string[]> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ValidationError) {
      return (error.data as { errors: { message: string }[] }).errors.map((e) => e.message)
    }
    throw error
  }
  return []
}

/** An edition holding a lesson plan and an exam, which publishes once the lesson plan has a place. */
async function edition(plan: { locations?: ('classroom' | 'live' | 'sweatbox')[] } = {}) {
  const scale = await payload.create({
    collection: 'grading-scales',
    data: {
      name: 'Example scale',
      points: ['Below', 'At', 'Above'].map((label, index) => ({
        label,
        description: label,
        number: index + 1,
      })),
    },
  })
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-LOC', title: 'Example Locations', authors: [author.cid!] },
  })
  const version = await payload.create({
    collection: 'course-versions',
    data: { course: course.id, number: 1, status: 'draft', gradingScale: scale.id },
  })
  await payload.update({
    collection: 'course-versions',
    id: version.id,
    data: { defaultMinimum: 2 },
  })
  const task = await payload.create({
    collection: 'tasks',
    data: { name: 'Radio', knowledgeStatement: 'Know it', skillStatement: 'Do it' },
  })
  const lesson = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-LOC-1',
      title: 'Radio',
      tasks: [{ task: task.id }],
      ...plan,
    },
  })
  const exam = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-LOC-2',
      title: 'Exam',
      isExam: true,
      tasks: [{ task: task.id }],
    },
  })
  await payload.update({
    collection: 'course-versions',
    id: version.id,
    data: { modules: [{ title: 'Tower', lessonPlans: [lesson.id, exam.id] }] },
  })
  return { course, version, lesson, exam }
}

const publish = (id: string, user: User = admin) =>
  payload.update({
    collection: 'course-versions',
    id,
    data: { status: 'published' },
    ...as(user),
  })

describe('where a lesson plan can be taught', () => {
  it('is saved in any combination, and a plan from before has none', async () => {
    const { lesson } = await edition()
    expect(lesson.locations ?? []).toEqual([])

    const saved = await payload.update({
      collection: 'lesson-plans',
      id: lesson.id,
      data: { locations: ['sweatbox', 'classroom'] },
      ...as(admin),
    })
    expect([...(saved.locations ?? [])].sort()).toEqual(['classroom', 'sweatbox'])
  })

  it('refuses publishing a plan that has none, naming it, but not an exam', async () => {
    const { version } = await edition()
    expect(await faultsOf(publish(version.id))).toEqual([
      "X-LOC-1 doesn't say where it can be taught.",
    ])
  })

  it('publishes once the plan has one, the exam still having none', async () => {
    const { version, exam } = await edition({ locations: ['live'] })
    expect(exam.locations ?? []).toEqual([])
    expect((await publish(version.id)).status).toBe('published')
  })

  it('serves them in the order classroom, live, sweatbox, and [] when none', async () => {
    const { lesson, exam } = await edition({ locations: ['sweatbox', 'classroom', 'live'] })
    const { status, body } = await callEndpoint(payload, '/courseware/courses/X-LOC/draft')
    expect(status).toBe(200)
    const plans = body.modules[0].lessonPlans as { id: string; locations: string[] }[]
    expect(plans.find((plan) => plan.id === lesson.id)?.locations).toEqual([
      'classroom',
      'live',
      'sweatbox',
    ])
    expect(plans.find((plan) => plan.id === exam.id)?.locations).toEqual([])
  })

  it('is carried by a new edition and by a duplicate', async () => {
    const { course, version, lesson } = await edition({ locations: ['classroom', 'sweatbox'] })
    await publish(version.id)
    const { status } = await callEndpoint(payload, `/courseware/courses/${course.id}/editions`, {
      method: 'post',
      token: null,
      user: admin,
    })
    expect(status).toBe(201)
    const copies = await payload.find({
      collection: 'lesson-plans',
      where: { code: { equals: 'X-LOC-1' } },
      depth: 0,
      pagination: false,
    })
    expect(copies.docs).toHaveLength(2)
    for (const copy of copies.docs) expect(copy.locations).toEqual(['classroom', 'sweatbox'])

    const duplicate = await payload.duplicate({
      collection: 'lesson-plans',
      id: lesson.id,
      depth: 0,
      ...as(admin),
    })
    expect(duplicate.locations).toEqual(['classroom', 'sweatbox'])
  })

  it('stays editable on a published edition by staff, clearing included', async () => {
    const { version, lesson } = await edition({ locations: ['live'] })
    await publish(version.id)
    const widened = await payload.update({
      collection: 'lesson-plans',
      id: lesson.id,
      data: { locations: ['classroom', 'live'] },
      ...as(admin),
    })
    expect([...(widened.locations ?? [])].sort()).toEqual(['classroom', 'live'])
    const cleared = await payload.update({
      collection: 'lesson-plans',
      id: lesson.id,
      data: { locations: [] },
      ...as(admin),
    })
    expect(cleared.locations ?? []).toEqual([])
  })

  it('is refused to a course author on a published edition, and theirs to change in a draft', async () => {
    const { version, lesson } = await edition({ locations: ['live'] })
    const inDraft = await payload.update({
      collection: 'lesson-plans',
      id: lesson.id,
      data: { locations: ['classroom'] },
      ...as(author),
    })
    expect(inDraft.locations).toEqual(['classroom'])

    await publish(version.id)
    for (const locations of [['live'], [], ['classroom', 'sweatbox']] as const) {
      expect(
        await faultsOf(
          payload.update({
            collection: 'lesson-plans',
            id: lesson.id,
            data: { locations: [...locations] },
            ...as(author),
          }),
        ),
      ).toEqual([PLAN_STRUCTURE])
    }
    const after = await payload.findByID({ collection: 'lesson-plans', id: lesson.id, depth: 0 })
    expect(after.locations).toEqual(['classroom'])

    // Sending it as it is, as the form does, is not a change; wording still saves.
    const reworded = await payload.update({
      collection: 'lesson-plans',
      id: lesson.id,
      data: { locations: ['classroom'], title: 'Radio, reworded' },
      ...as(author),
    })
    expect(reworded.title).toBe('Radio, reworded')
  })
})
