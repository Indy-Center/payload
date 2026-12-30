import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, scenarioSetup, testPayload } from './helpers'

let payload: Payload
let admin: User
let lead: User
let author: User
let otherAuthor: User

beforeAll(async () => {
  payload = await testPayload()
})

async function account(email: string, cid: string, roles: User['roles'] = []): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', cid, roles },
  })
}

/** Two made-up courses, each with a draft and an author. */
async function courses() {
  const own = await payload.create({
    collection: 'courses',
    data: { code: 'X-TWR', title: 'Example Tower', authors: [author.cid!] },
  })
  const other = await payload.create({
    collection: 'courses',
    data: { code: 'X-APP', title: 'Example Approach', authors: [otherAuthor.cid!] },
  })
  const ownDraft = await payload.create({
    collection: 'course-versions',
    data: { course: own.id, number: 1, status: 'draft' },
  })
  const otherDraft = await payload.create({
    collection: 'course-versions',
    data: { course: other.id, number: 1, status: 'draft' },
  })
  const task = await payload.create({
    collection: 'tasks',
    data: { name: 'Radio', knowledgeStatement: 'Know the words' },
  })
  return { own, other, ownDraft, otherDraft, task }
}

const as = (user: User) => ({ user, overrideAccess: false })

beforeEach(async () => {
  await resetDatabase(payload)
  admin = await account('admin@example.com', '1000000', ['training:admin'])
  lead = await account('lead@example.com', '1000009', ['training:lead'])
  author = await account('author@example.com', '1000001')
  otherAuthor = await account('other@example.com', '1000002')
})

describe('the task list', () => {
  it('is created, edited and retired by the Training Admin and leads only', async () => {
    for (const user of [admin, lead]) {
      const task = await payload.create({
        collection: 'tasks',
        data: { name: 'Radio' },
        ...as(user),
      })
      await payload.update({
        collection: 'tasks',
        id: task.id,
        data: { retired: true },
        ...as(user),
      })
    }

    await expect(
      payload.create({ collection: 'tasks', data: { name: 'Radio' }, ...as(author) }),
    ).rejects.toThrow()
    const existing = await payload.create({ collection: 'tasks', data: { name: 'Radio' } })
    await expect(
      payload.update({
        collection: 'tasks',
        id: existing.id,
        data: { name: 'Renamed' },
        ...as(author),
      }),
    ).rejects.toThrow()
  })
})

describe('a task’s knowledge and skill statements', () => {
  it('are set and cleared by the Training Admin and leads', async () => {
    for (const user of [admin, lead]) {
      const task = await payload.create({
        collection: 'tasks',
        data: { name: 'Radio' },
        ...as(user),
      })
      const set = await payload.update({
        collection: 'tasks',
        id: task.id,
        data: { knowledgeStatement: 'Phraseology', skillStatement: 'Speak it' },
        ...as(user),
      })
      expect(set).toMatchObject({ knowledgeStatement: 'Phraseology', skillStatement: 'Speak it' })

      const cleared = await payload.update({
        collection: 'tasks',
        id: task.id,
        data: { knowledgeStatement: null, skillStatement: '' },
        ...as(user),
      })
      expect(cleared.knowledgeStatement ?? '').toBe('')
      expect(cleared.skillStatement ?? '').toBe('')
    }
  })

  it('can be read but not changed by a course author', async () => {
    const task = await payload.create({
      collection: 'tasks',
      data: { name: 'Radio', knowledgeStatement: 'Phraseology', skillStatement: 'Speak it' },
    })

    const read = await payload.findByID({ collection: 'tasks', id: task.id, ...as(author) })
    expect(read).toMatchObject({ knowledgeStatement: 'Phraseology', skillStatement: 'Speak it' })

    for (const data of [{ knowledgeStatement: 'Changed' }, { skillStatement: 'Changed' }]) {
      await expect(
        payload.update({ collection: 'tasks', id: task.id, data, ...as(author) }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    }
    const after = await payload.findByID({ collection: 'tasks', id: task.id })
    expect(after).toMatchObject({ knowledgeStatement: 'Phraseology', skillStatement: 'Speak it' })
  })
})

describe('a course author', () => {
  it('edits their own course’s drafts, lesson plans and scenarios', async () => {
    const { own, ownDraft, task } = await courses()

    await payload.update({
      collection: 'course-versions',
      id: ownDraft.id,
      data: { description: 'Edited by the author' },
      ...as(author),
    })
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: {
        courseVersion: ownDraft.id,
        title: 'Radio',
        tasks: [{ task: task.id, teacherNotes: 'Ask about readbacks' }],
      },
      ...as(author),
    })
    await payload.update({
      collection: 'lesson-plans',
      id: plan.id,
      data: { title: 'Radio work' },
      ...as(author),
    })
    const scenario = await payload.create({
      collection: 'scenarios',
      data: {
        course: own.id,
        ...(await scenarioSetup(payload, 'Quiet')),
      },
      ...as(author),
    })

    expect(scenario.course).toMatchObject({ id: own.id })
  })

  it('cannot touch another course', async () => {
    const { other, otherDraft } = await courses()
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: otherDraft.id, title: 'Theirs' },
    })

    await expect(
      payload.update({
        collection: 'course-versions',
        id: otherDraft.id,
        data: { description: 'Not mine' },
        ...as(author),
      }),
    ).rejects.toThrow()
    await expect(
      payload.update({
        collection: 'lesson-plans',
        id: plan.id,
        data: { title: 'Not mine' },
        ...as(author),
      }),
    ).rejects.toThrow()
    await expect(
      payload.create({
        collection: 'lesson-plans',
        data: { courseVersion: otherDraft.id, title: 'Not mine' },
        ...as(author),
      }),
    ).rejects.toThrow()
    await expect(
      payload.create({
        collection: 'scenarios',
        data: {
          course: other.id,
          ...(await scenarioSetup(payload, 'Not mine')),
        },
        ...as(author),
      }),
    ).rejects.toThrow('You are not allowed to perform this action.')
  })

  it('picks an ATCTrainer scenario on their own course’s scenario, and not on another’s', async () => {
    const { own, other } = await courses()
    const quiet = await scenarioSetup(payload, 'Quiet')
    const mine = await payload.create({
      collection: 'scenarios',
      data: { course: own.id, ...quiet },
    })
    const theirs = await payload.create({
      collection: 'scenarios',
      data: { course: other.id, ...quiet },
    })
    const { atctrainerScenario } = await scenarioSetup(payload, 'Busy')
    const pick = (id: string) =>
      payload.update({
        collection: 'scenarios',
        id,
        depth: 0,
        data: { atctrainerScenario },
        ...as(author),
      })

    expect(await pick(mine.id)).toMatchObject({ atctrainerScenario, name: 'Busy' })
    await expect(pick(theirs.id)).rejects.toThrow('You are not allowed to perform this action.')
  })

  it('cannot move their own records into another course', async () => {
    const { own, other, ownDraft, otherDraft } = await courses()
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: ownDraft.id, title: 'Mine' },
    })
    const scenario = await payload.create({
      collection: 'scenarios',
      data: {
        course: own.id,
        ...(await scenarioSetup(payload, 'Mine')),
      },
    })

    for (const move of [
      () =>
        payload.update({
          collection: 'lesson-plans',
          id: plan.id,
          data: { courseVersion: otherDraft.id },
          ...as(author),
        }),
      () =>
        payload.update({
          collection: 'course-versions',
          id: ownDraft.id,
          data: { course: other.id },
          ...as(author),
        }),
      () =>
        payload.update({
          collection: 'scenarios',
          id: scenario.id,
          data: { course: other.id },
          ...as(author),
        }),
    ]) {
      await expect(move()).rejects.toThrow()
    }
  })

  it('cannot change who authors a course', async () => {
    const { own } = await courses()
    await expect(
      payload.update({
        collection: 'courses',
        id: own.id,
        data: { authors: [author.cid!, '1000003'] },
        ...as(author),
      }),
    ).rejects.toThrow()
  })

  it('cannot publish, nor change a published version’s time', async () => {
    const { ownDraft } = await courses()

    await payload.update({
      collection: 'course-versions',
      id: ownDraft.id,
      data: { status: 'published' },
      ...as(author),
    })
    expect(
      (await payload.findByID({ collection: 'course-versions', id: ownDraft.id })).status,
    ).toBe('draft')

    await payload.db.updateOne({
      collection: 'course-versions',
      id: ownDraft.id,
      data: { status: 'published' },
    })
    await expect(
      payload.update({
        collection: 'course-versions',
        id: ownDraft.id,
        data: { time: 45 },
        ...as(author),
      }),
    ).rejects.toThrow('You are not allowed to perform this action.')
  })

  it('cannot retire a scenario', async () => {
    const { own } = await courses()
    const scenario = await payload.create({
      collection: 'scenarios',
      data: {
        course: own.id,
        ...(await scenarioSetup(payload, 'Quiet')),
      },
    })

    await payload.update({
      collection: 'scenarios',
      id: scenario.id,
      data: { retired: true },
      ...as(author),
    })

    expect((await payload.findByID({ collection: 'scenarios', id: scenario.id })).retired).toBe(
      false,
    )
  })

  it('cannot manage CMS accounts', async () => {
    await expect(
      payload.create({
        collection: 'users',
        data: { email: 'new@example.com', password: 'example-password' },
        ...as(author),
      }),
    ).rejects.toThrow()
  })
})

describe('the Training Admin and leads', () => {
  it('publish', async () => {
    const { ownDraft } = await courses()
    const scale = await payload.create({
      collection: 'grading-scales',
      data: {
        name: 'Two point',
        points: [
          { label: 'No', number: 0 },
          { label: 'Yes', number: 1 },
        ],
      },
      ...as(lead),
    })
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: {
        courseVersion: ownDraft.id,
        code: 'X-TWR-1',
        title: 'Radio',
        minimum: 2,
        locations: ['classroom'],
      },
    })
    const task = await payload.create({
      collection: 'tasks',
      data: { name: 'Readbacks', skillStatement: 'Read one back' },
    })
    await payload.update({
      collection: 'lesson-plans',
      id: plan.id,
      data: { tasks: [{ task: task.id }] },
    })

    const published = await payload.update({
      collection: 'course-versions',
      id: ownDraft.id,
      data: {
        gradingScale: scale.id,
        defaultMinimum: 2,
        modules: [{ title: 'Tower', lessonPlans: [plan.id] }],
        status: 'published',
      },
      ...as(lead),
    })

    expect(published.status).toBe('published')
  })

  it('manage CMS accounts; only the Training Admin gives roles', async () => {
    const created = await payload.create({
      collection: 'users',
      data: { email: 'new@example.com', password: 'example-password', cid: '1000004' },
      ...as(lead),
    })
    await payload.update({
      collection: 'users',
      id: created.id,
      data: { roles: ['training:lead'] },
      ...as(lead),
    })
    expect((await payload.findByID({ collection: 'users', id: created.id })).roles).toEqual([])

    await payload.update({
      collection: 'users',
      id: created.id,
      data: { roles: ['training:lead'] },
      ...as(admin),
    })
    expect((await payload.findByID({ collection: 'users', id: created.id })).roles).toEqual([
      'training:lead',
    ])
  })
})
