import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CourseVersionDocument } from '@/courseware/document'
import { callEndpoint, paragraph, resetDatabase, testPayload } from './helpers'

const TRAINING_TOKEN = 'test-training-token'
process.env.TRAINING_API_TOKEN = TRAINING_TOKEN

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

/** A made-up course with one version holding one module of two lesson plans. */
async function courseWithVersion(status: 'draft' | 'published' = 'draft') {
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-TWR', title: 'Example Tower', authors: ['1000001'] },
  })
  const version = await payload.create({
    collection: 'course-versions',
    data: {
      course: course.id,
      number: 1,
      status: 'draft',
      description: 'The first edition',
      time: 600,
      completionStandard: 'Pass every lesson plan.',
    },
  })
  const first = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-TWR-1',
      title: 'Runways',
      description: 'Which runway is in use',
      body: paragraph('Read about runways.'),
      time: 60,
      isExam: false,
    },
  })
  const second = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-TWR-2',
      title: 'Exam',
      time: 90,
      isExam: true,
    },
  })
  await payload.update({
    collection: 'course-versions',
    id: version.id,
    data: {
      modules: [
        { title: 'Tower', description: 'Working the tower', lessonPlans: [second.id, first.id] },
      ],
    },
  })
  if (status === 'published') {
    // Below the API: publishing has its own rules and tests (08).
    await payload.db.updateOne({
      collection: 'course-versions',
      id: version.id,
      data: { status: 'published' },
    })
    await payload.db.updateOne({
      collection: 'courses',
      id: course.id,
      data: { currentVersion: version.id },
    })
  }
  return { course, version, first, second }
}

describe('the one-document course version', () => {
  it('returns a draft version fully resolved, modules and lesson plans in order', async () => {
    const { course, version, first, second } = await courseWithVersion()

    const { status, body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    expect(status).toBe(200)
    expect(body.course).toEqual({
      id: course.id,
      code: 'X-TWR',
      title: 'Example Tower',
      authors: ['1000001'],
      prerequisitesNote: '',
      consolidation: null,
      ratingExam: null,
      academyExam: null,
      estimatedWeeks: null,
      moodleUrl: null,
      prerequisites: [],
      credentialIssued: null,
    })
    expect(body.version).toEqual({
      id: version.id,
      number: 1,
      status: 'draft',
      description: 'The first edition',
      time: 600,
      completionStandard: 'Pass every lesson plan.',
      updatedAt: expect.any(String),
    })
    expect(body.modules).toHaveLength(1)
    expect(body.modules[0]).toMatchObject({ title: 'Tower', description: 'Working the tower' })
    expect(body.modules[0].lessonPlans.map((plan: { id: string }) => plan.id)).toEqual([
      second.id,
      first.id,
    ])
    expect(body.modules[0].lessonPlans[1]).toMatchObject({
      code: 'X-TWR-1',
      title: 'Runways',
      description: 'Which runway is in use',
      time: 60,
      isExam: false,
    })
    expect(body.modules[0].lessonPlans[1].bodyHtml).toContain('Read about runways.')
  })

  it("carries the course's enrolment facts, exams as their rating", async () => {
    const { course } = await courseWithVersion()
    await payload.update({
      collection: 'courses',
      id: course.id,
      data: {
        prerequisitesNote: 'Read the example policy first.',
        consolidation: { hours: 12, positionTypes: ['GND', 'TWR'] },
        ratingExam: 'S2',
        academyExam: 'S3',
        estimatedWeeks: { min: 4, max: 8 },
        moodleUrl: 'https://moodle.example.com/course/1',
      },
    })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    expect(body.course).toEqual({
      id: course.id,
      code: 'X-TWR',
      title: 'Example Tower',
      authors: ['1000001'],
      prerequisitesNote: 'Read the example policy first.',
      consolidation: { hours: 12, positionTypes: ['GND', 'TWR'] },
      ratingExam: 'S2',
      academyExam: 'S3',
      estimatedWeeks: { min: 4, max: 8 },
      moodleUrl: 'https://moodle.example.com/course/1',
      prerequisites: [],
      credentialIssued: null,
    })
  })

  it('has no current version until one is published', async () => {
    await courseWithVersion()

    const { status } = await callEndpoint(payload, '/courseware/courses/X-TWR/current')

    expect(status).toBe(404)
  })

  it('returns the published version as current, and no draft beside it', async () => {
    const { version } = await courseWithVersion('published')

    const current = await callEndpoint(payload, '/courseware/courses/X-TWR/current')
    const draft = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    expect(current.status).toBe(200)
    expect(current.body.version).toMatchObject({ id: version.id, status: 'published' })
    expect(draft.status).toBe(404)
  })

  it('answers 404 for a course that does not exist', async () => {
    const { status } = await callEndpoint(payload, '/courseware/courses/NOPE/current')
    expect(status).toBe(404)
  })

  it('refuses a request with no credential or a wrong one', async () => {
    await courseWithVersion('published')

    const none = await callEndpoint(payload, '/courseware/courses/X-TWR/current', { token: null })
    const wrong = await callEndpoint(payload, '/courseware/courses/X-TWR/current', {
      token: 'not-it',
    })

    expect(none.status).toBe(401)
    expect(wrong.status).toBe(401)
  })

  it("answers training-tools' credential as it does the library's", async () => {
    const { version } = await courseWithVersion('published')

    const fromLibrary = await callEndpoint(payload, '/courseware/courses/X-TWR/current')
    const fromTraining = await callEndpoint(payload, '/courseware/courses/X-TWR/current', {
      token: TRAINING_TOKEN,
    })

    expect(fromTraining.status).toBe(200)
    expect(fromTraining.body.version).toMatchObject({ id: version.id, status: 'published' })
    expect(fromTraining.body).toEqual(fromLibrary.body)
  })
})

/** The served lesson plan with this code, from a course-version document. */
function servedPlan(body: CourseVersionDocument, code: string) {
  const found = body.modules
    .flatMap((module) => module.lessonPlans)
    .find((plan) => plan.code === code)
  if (!found) throw new Error(`No lesson plan ${code} in the document`)
  return found
}

/** A made-up lesson plan with two resources and a three-level outline picking from them. */
async function planWithOutline(courseVersion: string, code: string) {
  const created = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion,
      code,
      title: 'Outlined',
      resources: [
        { title: 'Chart', url: 'https://example.test/chart' },
        { title: 'Answers', url: 'https://example.test/answers', teacherOnly: true },
      ],
    },
  })
  const [chart, answers] = created.resources!.map((row) => row.id!)
  const plan = await payload.update({
    collection: 'lesson-plans',
    id: created.id,
    data: {
      lessonOutline: [
        {
          title: 'Warm up',
          body: 'Line one\nLine two',
          teacherNote: 'Keep it short',
          resources: [answers, chart],
          items: [
            {
              title: 'Review',
              body: 'Go through it',
              teacherNote: 'Allow ten minutes',
              resources: [chart],
              items: [
                { title: 'Quiz', body: 'Ten questions', resources: [answers, chart] },
                { title: 'Recap', teacherNote: 'Ask for questions' },
              ],
            },
            { title: 'Discuss' },
          ],
        },
        { title: 'Wrap up', resources: [answers] },
      ],
    },
  })
  return { plan, chart, answers }
}

describe("a lesson plan's outline", () => {
  it('is [] when the lesson plan has none', async () => {
    const { first } = await courseWithVersion()

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    expect(servedPlan(body, first.code!).outline).toEqual([])
  })

  it('serves three levels in order, with picks in pick order and [] items at the last', async () => {
    const { version } = await courseWithVersion()
    const { plan, chart, answers } = await planWithOutline(version.id, 'X-TWR-3')
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Only', lessonPlans: [plan.id] }] },
    })
    const rows = plan.lessonOutline!

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    const served = servedPlan(body, 'X-TWR-3')
    expect(served.resources.map((resource) => resource.id)).toEqual([chart, answers])
    expect(served.outline).toEqual([
      {
        id: rows[0].id,
        title: 'Warm up',
        body: 'Line one\nLine two',
        teacherNote: 'Keep it short',
        resources: [answers, chart],
        items: [
          {
            id: rows[0].items![0].id,
            title: 'Review',
            body: 'Go through it',
            teacherNote: 'Allow ten minutes',
            resources: [chart],
            items: [
              {
                id: rows[0].items![0].items![0].id,
                title: 'Quiz',
                body: 'Ten questions',
                teacherNote: '',
                resources: [answers, chart],
                items: [],
              },
              {
                id: rows[0].items![0].items![1].id,
                title: 'Recap',
                body: '',
                teacherNote: 'Ask for questions',
                resources: [],
                items: [],
              },
            ],
          },
          {
            id: rows[0].items![1].id,
            title: 'Discuss',
            body: '',
            teacherNote: '',
            resources: [],
            items: [],
          },
        ],
      },
      {
        id: rows[1].id,
        title: 'Wrap up',
        body: '',
        teacherNote: '',
        resources: [answers],
        items: [],
      },
    ])
  })

  it('leaves out a pick whose resource row is gone, and keeps the item', async () => {
    const { version } = await courseWithVersion()
    const { plan, answers } = await planWithOutline(version.id, 'X-TWR-3')
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Only', lessonPlans: [plan.id] }] },
    })
    // Below the API: a save drops such picks, so take the resource row away underneath it.
    await payload.db.updateOne({
      collection: 'lesson-plans',
      id: plan.id,
      data: {
        resources: [{ id: answers, title: 'Answers', url: 'https://example.test/answers' }],
        lessonOutline: plan.lessonOutline,
      },
    })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    const served = servedPlan(body, 'X-TWR-3')
    expect(served.resources.map((resource) => resource.id)).toEqual([answers])
    const review = served.outline[0].items[0]
    expect(review.title).toBe('Review')
    expect(review.resources).toEqual([])
    expect(served.outline[0].resources).toEqual([answers])
  })

  it("serves the draft's own outline in /draft and the published one in /current", async () => {
    const { course, version } = await courseWithVersion('published')
    const published = await planWithOutline(version.id, 'X-TWR-3')
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Only', lessonPlans: [published.plan.id] }] },
    })
    const before = await callEndpoint(payload, '/courseware/courses/X-TWR/current')
    // The draft is a copy made by starting an edition, as a lead does.
    const admin = await payload.create({
      collection: 'users',
      data: {
        email: 'admin@example.com',
        password: 'example-password',
        cid: '1000000',
        roles: ['training:admin'],
      },
    })
    const started = await callEndpoint(payload, `/courseware/courses/${course.id}/editions`, {
      method: 'post',
      token: null,
      user: admin,
    })
    expect(started.status).toBe(201)
    const {
      docs: [copy],
    } = await payload.find({
      collection: 'lesson-plans',
      where: {
        and: [
          { courseVersion: { equals: started.body.edition.id } },
          { code: { equals: 'X-TWR-3' } },
        ],
      },
      depth: 0,
    })
    const [warmUp, wrapUp] = copy.lessonOutline!
    const [review, discuss] = warmUp.items!
    // Change an item at the second level and one at the third, on the copy only.
    await payload.update({
      collection: 'lesson-plans',
      id: copy.id,
      data: {
        lessonOutline: [
          {
            ...warmUp,
            items: [
              {
                ...review,
                title: 'Changed in the draft',
                items: [{ ...review.items![0], title: 'Quiz, changed' }, review.items![1]],
              },
              discuss,
            ],
          },
          wrapUp,
        ],
      },
    })

    const current = await callEndpoint(payload, '/courseware/courses/X-TWR/current')
    const next = await callEndpoint(payload, '/courseware/courses/X-TWR/draft')

    type Served = { title: string; items: Served[] }
    const titles = (items: Served[]): unknown[] =>
      items.map(({ title, items: children }) => [title, titles(children)])
    // /current is as published, untouched by the change on the copy.
    expect(servedPlan(current.body, 'X-TWR-3').outline).toEqual(
      servedPlan(before.body, 'X-TWR-3').outline,
    )
    expect(titles(servedPlan(current.body, 'X-TWR-3').outline)).toEqual([
      [
        'Warm up',
        [
          [
            'Review',
            [
              ['Quiz', []],
              ['Recap', []],
            ],
          ],
          ['Discuss', []],
        ],
      ],
      ['Wrap up', []],
    ])
    expect(titles(servedPlan(next.body, 'X-TWR-3').outline)).toEqual([
      [
        'Warm up',
        [
          [
            'Changed in the draft',
            [
              ['Quiz, changed', []],
              ['Recap', []],
            ],
          ],
          ['Discuss', []],
        ],
      ],
      ['Wrap up', []],
    ])
  })

  it("is the same for training-tools' credential", async () => {
    const { version } = await courseWithVersion('published')
    const { plan } = await planWithOutline(version.id, 'X-TWR-3')
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Only', lessonPlans: [plan.id] }] },
    })

    const fromLibrary = await callEndpoint(payload, '/courseware/courses/X-TWR/current')
    const fromTraining = await callEndpoint(payload, '/courseware/courses/X-TWR/current', {
      token: TRAINING_TOKEN,
    })

    const outline = servedPlan(fromTraining.body, 'X-TWR-3').outline
    expect(outline).toHaveLength(2)
    expect(outline).toEqual(servedPlan(fromLibrary.body, 'X-TWR-3').outline)
  })
})

/**
 * A made-up course whose edition holds `placed` lesson plans in its modules and `unplaced` more of
 * its own outside them; the edition is live when `live`, otherwise a draft.
 */
async function courseWithPlans(placed: number, options: { live: boolean; unplaced?: number }) {
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-APP', title: 'Example Approach' },
  })
  const edition = await payload.create({
    collection: 'course-versions',
    // Numbered on save; the number given is ignored.
    data: { course: course.id, number: 1, status: 'draft' },
  })
  const plans = []
  for (let index = 0; index < placed + (options.unplaced ?? 0); index++) {
    plans.push(
      await payload.create({
        collection: 'lesson-plans',
        data: { courseVersion: edition.id, code: `X-APP-${index + 1}`, title: 'Example' },
      }),
    )
  }
  const inModules = plans.slice(0, placed).map((plan) => plan.id)
  await payload.update({
    collection: 'course-versions',
    id: edition.id,
    data: {
      modules: [
        { title: 'First half', lessonPlans: inModules.slice(0, 3) },
        { title: 'Second half', lessonPlans: inModules.slice(3) },
      ],
    },
  })
  if (options.live) {
    // Below the API: publishing has its own rules and tests.
    await payload.db.updateOne({
      collection: 'course-versions',
      id: edition.id,
      data: { status: 'published' },
    })
    await payload.db.updateOne({
      collection: 'courses',
      id: course.id,
      data: { currentVersion: edition.id },
    })
  }
  return course
}

describe("a course's estimated weeks", () => {
  const weeksOf = async (which: 'current' | 'draft') =>
    (await callEndpoint(payload, `/courseware/courses/X-APP/${which}`)).body.course.estimatedWeeks

  it('are worked out from the live edition: a week per lesson plan, and 20% more', async () => {
    await courseWithPlans(10, { live: true })

    expect(await weeksOf('current')).toEqual({ min: 10, max: 12 })
  })

  it('count the live edition’s lesson plans in no module too', async () => {
    await courseWithPlans(8, { live: true, unplaced: 2 })

    expect(await weeksOf('current')).toEqual({ min: 10, max: 12 })
  })

  it('round the long end up', async () => {
    await courseWithPlans(7, { live: true })

    expect(await weeksOf('current')).toEqual({ min: 7, max: 9 })
  })

  it('are the override when one is set, in place of the worked-out range', async () => {
    const course = await courseWithPlans(10, { live: true })
    await payload.update({
      collection: 'courses',
      id: course.id,
      data: { estimatedWeeks: { min: 4, max: 6 } },
    })

    expect(await weeksOf('current')).toEqual({ min: 4, max: 6 })
  })

  it('come from the live edition in a draft edition’s document too', async () => {
    const course = await courseWithPlans(7, { live: true })
    await payload.create({
      collection: 'course-versions',
      data: { course: course.id, number: 2, status: 'draft' },
    })

    expect(await weeksOf('draft')).toEqual({ min: 7, max: 9 })
  })

  it('are null with no live edition and no override, whatever a draft holds', async () => {
    await courseWithPlans(10, { live: false })

    expect(await weeksOf('draft')).toBeNull()
  })

  it('are the override for a course with no editions', async () => {
    await payload.create({
      collection: 'courses',
      data: { code: 'X-CTR', title: 'Example Center', estimatedWeeks: { min: 4, max: 8 } },
    })
    // The document needs an edition to be served; a draft adds no live one.
    const course = await payload.find({
      collection: 'courses',
      where: { code: { equals: 'X-CTR' } },
    })
    await payload.create({
      collection: 'course-versions',
      data: { course: course.docs[0].id, number: 1, status: 'draft' },
    })

    const { body } = await callEndpoint(payload, '/courseware/courses/X-CTR/draft')

    expect(body.course.estimatedWeeks).toEqual({ min: 4, max: 8 })
  })

  it('leave out a lesson plan of another edition placed in a live module', async () => {
    const course = await courseWithPlans(7, { live: true })
    const liveId = (await payload.findByID({ collection: 'courses', id: course.id, depth: 0 }))
      .currentVersion as string
    const live = await payload.findByID({ collection: 'course-versions', id: liveId, depth: 0 })
    const other = await payload.create({
      collection: 'course-versions',
      data: { course: course.id, number: 2, status: 'draft' },
    })
    const stray = await payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: other.id, code: 'X-APP-99', title: 'Elsewhere' },
    })
    // Below the API, which would not place another edition's plan.
    await payload.db.updateOne({
      collection: 'course-versions',
      id: liveId,
      data: {
        modules: (live.modules ?? []).map((module, index) => ({
          ...module,
          lessonPlans: [...(module.lessonPlans ?? []), ...(index === 0 ? [stray.id] : [])],
        })),
      },
    })
    const placed = (
      await payload.findByID({ collection: 'course-versions', id: liveId, depth: 0 })
    ).modules?.flatMap((module) => module.lessonPlans ?? [])
    expect(placed).toContain(stray.id)

    expect(await weeksOf('current')).toEqual({ min: 7, max: 9 })
  })
})

describe('the course list', () => {
  it('lists every course with its current version and newest draft', async () => {
    const { course, version } = await courseWithVersion('published')
    const next = await payload.create({
      collection: 'course-versions',
      data: { course: course.id, number: 2, status: 'draft' },
    })
    const other = await payload.create({
      collection: 'courses',
      data: { code: 'X-APP', title: 'Example Approach' },
    })

    const { status, body } = await callEndpoint(payload, '/courseware/courses')

    expect(status).toBe(200)
    expect(body.courses).toEqual([
      {
        id: other.id,
        code: 'X-APP',
        title: 'Example Approach',
        authors: [],
        currentVersion: null,
        draftVersion: null,
      },
      {
        id: course.id,
        code: 'X-TWR',
        title: 'Example Tower',
        authors: ['1000001'],
        currentVersion: { id: version.id, number: 1 },
        draftVersion: { id: next.id, number: 2 },
      },
    ])
  })

  it('refuses a request without the library credential', async () => {
    const { status } = await callEndpoint(payload, '/courseware/courses', { token: null })
    expect(status).toBe(401)
  })
})

const UNAUTHORIZED = { status: 401, body: { error: 'Unauthorized' } }
const NOT_FOUND = { status: 404, body: { error: 'Not found' } }

/**
 * A made-up course with a numbered scale and three editions: 1 and 2 published (2 is current), 3 a
 * draft. The older edition's plans name places out of order and a task that is retired since.
 */
async function editionsOfOneCourse() {
  const scale = await payload.create({
    collection: 'grading-scales',
    data: {
      name: 'Example scale',
      points: ['Below', 'At', 'Above'].map((label, index) => ({
        label,
        description: `${label} the standard`,
        number: index * 2,
      })),
    },
  })
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-GRD', title: 'Example Grading' },
  })
  const task = await payload.create({ collection: 'tasks', data: { name: 'Vectors' } })
  const edition = async (number: number, status: 'draft' | 'published') => {
    const version = await payload.create({
      collection: 'course-versions',
      data: {
        course: course.id,
        number,
        status: 'draft',
        gradingScale: scale.id,
        defaultMinimum: 2,
      },
    })
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: {
        courseVersion: version.id,
        code: `X-GRD-${number}`,
        title: `Plan ${number}`,
        minimum: 3,
        locations: ['sweatbox', 'classroom'],
        tasks: [{ task: task.id }],
      },
    })
    await payload.update({
      collection: 'course-versions',
      id: version.id,
      data: { modules: [{ title: 'Radar', lessonPlans: [plan.id] }] },
    })
    if (status === 'published') {
      // Below the API: publishing has its own rules and tests.
      await payload.db.updateOne({
        collection: 'course-versions',
        id: version.id,
        data: { status: 'published' },
      })
      await payload.db.updateOne({
        collection: 'courses',
        id: course.id,
        data: { currentVersion: version.id },
      })
    }
    return version
  }
  const older = await edition(1, 'published')
  const newer = await edition(2, 'published')
  const draft = await edition(3, 'draft')
  return { course, older, newer, draft, task }
}

describe('who may make each read', () => {
  const reads = [
    '/courseware/courses',
    '/courseware/courses/X-GRD/current',
    '/courseware/courses/X-GRD/draft',
    '/courseware/versions/ID',
    '/courseware/catalogue',
  ]
  // Training-tools' key is refused on a draft, and nothing else.
  const trainingMay = (path: string) => !path.endsWith('/draft')

  it('answers each key and none as the contract says', async () => {
    const { older } = await editionsOfOneCourse()

    for (const read of reads) {
      const path = read.replace('ID', older.id)
      expect((await callEndpoint(payload, path)).status).toBe(200)
      expect((await callEndpoint(payload, path, { token: TRAINING_TOKEN })).status).toBe(
        trainingMay(path) ? 200 : 401,
      )
      expect(await callEndpoint(payload, path, { token: null })).toEqual(UNAUTHORIZED)
      expect(await callEndpoint(payload, path, { token: 'not-it' })).toEqual(UNAUTHORIZED)
    }
  })
})

describe('a published edition by its id', () => {
  it('is exactly what /current answers for the current edition, for either key', async () => {
    const { newer } = await editionsOfOneCourse()

    const current = await callEndpoint(payload, '/courseware/courses/X-GRD/current')
    for (const token of [undefined, TRAINING_TOKEN]) {
      const byId = await callEndpoint(payload, `/courseware/versions/${newer.id}`, { token })
      expect(byId.status).toBe(200)
      expect(byId.body).toEqual(current.body)
    }
    expect(current.body.version).toMatchObject({ id: newer.id, number: 2 })
  })

  it('carries the numbers and the places in order', async () => {
    const { newer } = await editionsOfOneCourse()

    const { body } = await callEndpoint(payload, `/courseware/versions/${newer.id}`)

    expect(body.scale.points.map((point: { number: number }) => point.number)).toEqual([0, 2, 4])
    expect(body.defaultMinimum).toMatchObject({ position: 2, number: 2 })
    expect(body.modules[0].lessonPlans[0].minimum).toMatchObject({ position: 3, number: 4 })
    expect(body.modules[0].lessonPlans[0].locations).toEqual(['classroom', 'sweatbox'])
  })

  it('is an older edition as it was, retired task and all, as /current served it', async () => {
    const { course, older, newer, task } = await editionsOfOneCourse()
    await payload.update({ collection: 'tasks', id: task.id, data: { retired: true } })
    const current = (id: string) =>
      payload.db.updateOne({ collection: 'courses', id: course.id, data: { currentVersion: id } })

    // What /current serves for the older edition while it is the current one.
    await current(older.id)
    const asCurrent = await callEndpoint(payload, '/courseware/courses/X-GRD/current')
    await current(newer.id)
    const byId = await callEndpoint(payload, `/courseware/versions/${older.id}`)

    expect(asCurrent.body.version.id).toBe(older.id)
    expect(byId.status).toBe(200)
    expect(byId.body).toEqual(asCurrent.body)
    // The retired task is still on the plan.
    expect(byId.body.modules[0].lessonPlans[0].tasks).toHaveLength(1)
  })

  it('is a 404 for a draft, an unknown id and a malformed one', async () => {
    const { draft } = await editionsOfOneCourse()
    const unknown = '0190b1c2-0000-7000-8000-000000000000'

    for (const id of [draft.id, unknown, 'not-an-id', '1', '%20']) {
      for (const token of [undefined, TRAINING_TOKEN]) {
        expect(await callEndpoint(payload, `/courseware/versions/${id}`, { token })).toEqual(
          NOT_FOUND,
        )
      }
    }
  })
})

describe('retire, never delete', () => {
  it('refuses to delete any courseware record, even for a signed-in user', async () => {
    const { course, version, first } = await courseWithVersion()
    const user = await payload.create({
      collection: 'users',
      data: { email: 'engineer@example.com', password: 'example-password' },
    })

    for (const [collection, id] of [
      ['courses', course.id],
      ['course-versions', version.id],
      ['lesson-plans', first.id],
    ] as const) {
      await expect(
        payload.delete({ collection, id, overrideAccess: false, user }),
      ).rejects.toThrow()
      expect(await payload.findByID({ collection, id })).toBeTruthy()
    }
  })
})
