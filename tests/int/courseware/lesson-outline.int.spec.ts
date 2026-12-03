import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, ValidationError, type Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { LessonPlan, User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from './helpers'

/** A lesson plan's outline (decisions 0077 and 0078), saved as a course author. */

let payload: Payload
let author: User
let admin: User
let lead: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  author = await payload.create({
    collection: 'users',
    data: { email: 'author@example.com', password: 'example-password', cid: '1000001' },
  })
  admin = await payload.create({
    collection: 'users',
    data: {
      email: 'admin@example.com',
      password: 'example-password',
      cid: '1000000',
      roles: ['training:admin'],
    },
  })
  lead = await payload.create({
    collection: 'users',
    data: {
      email: 'lead@example.com',
      password: 'example-password',
      cid: '1000002',
      roles: ['training:lead'],
    },
  })
})

const TOO_DEEP = "An outline goes three levels deep, so this item can't hold items of its own."
const PLAN_STRUCTURE =
  'This lesson plan is in a published edition, so changing its tasks, their order, whether each is required, its minimum, where it can be taught, the scenarios it offers or its edition is a structural change, which needs the Training Admin or a lead. Its wording and teacher notes can still change.'
const asAuthor = () => ({ user: author, overrideAccess: false, depth: 0 }) as const

// Made-up resource rows, with the ids the form would give them.
const CHART = 'aaaaaaaaaaaaaaaaaaaaaaa1'
const ANSWERS = 'aaaaaaaaaaaaaaaaaaaaaaa2'
const VIDEO = 'aaaaaaaaaaaaaaaaaaaaaaa3'
const UNKNOWN = 'aaaaaaaaaaaaaaaaaaaaaaaf'
const chart = { id: CHART, title: 'Chart', url: 'https://example.com/chart' }
const answers = {
  id: ANSWERS,
  title: 'Answers',
  url: 'https://example.com/answers',
  teacherOnly: true,
}
const video = { id: VIDEO, title: 'Video', url: 'https://example.com/video' }

/** An outline item as a save sends it. */
type Item = {
  title?: string
  body?: string
  teacherNote?: string
  resources?: string[]
  items?: Item[]
}
/** An outline read back, its row ids left out, and what is unset left as Payload gives it. */
type Outline = LessonPlan['lessonOutline']
type ReadItem = {
  id?: string | null
  title: string
  body?: string | null
  teacherNote?: string | null
  resources?: string[] | null
  items?: ReadItem[] | null
}

/** What each item holds, in order, without the ids Payload gives the rows. */
const wording = (outline: Outline): Item[] =>
  ((outline ?? []) as ReadItem[]).map(({ title, body, teacherNote, resources, items }) => ({
    title,
    ...(body ? { body } : {}),
    ...(teacherNote ? { teacherNote } : {}),
    ...(resources?.length ? { resources } : {}),
    ...(items?.length ? { items: wording(items as Outline) } : {}),
  }))

/** The item at these places: `itemAt(outline, 0, 1)` is the first item's second child. */
function itemAt(outline: Outline, ...places: number[]): ReadItem {
  let items = (outline ?? []) as ReadItem[]
  let found: ReadItem | undefined
  for (const place of places) {
    found = items[place]
    items = found?.items ?? []
  }
  if (!found) throw new Error(`No outline item at ${places.join(', ')}`)
  return found
}

/** Every row id in an outline. */
const rowIds = (outline: Outline): string[] =>
  ((outline ?? []) as ReadItem[]).flatMap((item) => [item.id!, ...rowIds(item.items as Outline)])

/** Every pick in an outline, item by item. */
const picks = (outline: Outline): string[] =>
  ((outline ?? []) as ReadItem[]).flatMap((item) => [
    ...(item.resources ?? []),
    ...picks(item.items as Outline),
  ])

const THREE_LEVELS: Item[] = [
  {
    title: 'Introduction',
    body: 'Say hello.\nSay what is next.',
    teacherNote: 'Keep it short.',
    resources: [CHART],
    items: [
      {
        title: 'Example group',
        teacherNote: 'Mention the example.',
        resources: [ANSWERS],
        items: [
          { title: 'Example item one', resources: [ANSWERS, CHART] },
          { title: 'Example item two', teacherNote: 'Hand out the sheet.', resources: [CHART] },
        ],
      },
      { title: 'Questions' },
    ],
  },
  { title: 'Debrief' },
]

/** A made-up course the author writes, its draft edition and one task. */
async function edition() {
  const scale = await payload.create({
    collection: 'grading-scales',
    data: {
      name: 'Two point',
      points: [
        { label: 'No', number: 0 },
        { label: 'Yes', number: 1 },
      ],
    },
  })
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-TWR', title: 'Example Tower', authors: [author.cid!] },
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
  const task = await payload.create({
    collection: 'tasks',
    data: { name: 'Radio', knowledgeStatement: 'Know radio' },
  })
  return { course, version, task }
}

/** That edition's lesson plan, with three resources and this outline, saved by the author. */
async function lessonPlan(outline: Item[] = THREE_LEVELS, status: 'draft' | 'published' = 'draft') {
  const { course, version, task } = await edition()
  const plan = await payload.create({
    collection: 'lesson-plans',
    data: {
      courseVersion: version.id,
      code: 'X-TWR-1',
      title: 'Radio',
      minimum: 2,
      locations: ['classroom'],
      tasks: [{ task: task.id }],
      resources: [chart, answers, video],
      lessonOutline: outline as Outline,
    },
    ...asAuthor(),
  })
  await payload.update({
    collection: 'course-versions',
    id: version.id,
    data: { modules: [{ title: 'Tower', lessonPlans: [plan.id] }], status },
  })
  return { course, plan }
}

/** A course author's save of a lesson plan. */
const save = (id: string, data: object) =>
  payload.update({ collection: 'lesson-plans', id, data, ...asAuthor() })

const read = (id: string) => payload.findByID({ collection: 'lesson-plans', id, ...asAuthor() })

async function refusal(promise: Promise<unknown>): Promise<{ path: string; message: string }[]> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ValidationError)
      return error.data.errors.map(({ path, message }) => ({ path, message }))
    throw error
  }
  throw new Error('Expected the save to be refused')
}

describe('a lesson outline', () => {
  it('is saved and read back with everything at every level, in order', async () => {
    const { version, task } = await edition()
    const plan = await payload.create({
      collection: 'lesson-plans',
      data: {
        courseVersion: version.id,
        code: 'X-TWR-1',
        title: 'Radio',
        tasks: [{ task: task.id }],
        resources: [chart, answers],
        lessonOutline: THREE_LEVELS as Outline,
      },
      ...asAuthor(),
    })

    const { lessonOutline } = await read(plan.id)
    expect(wording(lessonOutline)).toEqual(THREE_LEVELS)
    expect(new Set(rowIds(lessonOutline)).size).toBe(6)
  })

  it('is optional', async () => {
    const { plan } = await lessonPlan([])
    expect((await read(plan.id)).lessonOutline).toEqual([])
  })

  it('is left as it is by a save that does not send it', async () => {
    const { plan } = await lessonPlan()
    await save(plan.id, { title: 'Radio, revised' })
    expect((await read(plan.id)).lessonOutline).toEqual(plan.lessonOutline)
  })

  it('needs a title on an item at every level', async () => {
    const { plan } = await lessonPlan([])
    expect(await refusal(save(plan.id, { lessonOutline: [{ body: 'No title' }] }))).toEqual([
      { path: 'lessonOutline.0.title', message: 'This field is required.' },
    ])
    expect(
      await refusal(
        save(plan.id, {
          lessonOutline: [
            { title: 'One', items: [{ title: 'Two' }, { title: 'Also', items: [{ title: '' }] }] },
          ],
        }),
      ),
    ).toEqual([
      { path: 'lessonOutline.0.items.1.items.0.title', message: 'This field is required.' },
    ])
    expect((await read(plan.id)).lessonOutline).toEqual([])
  })
})

describe('a lesson outline in a published edition', () => {
  it('is changed in full by a course author', async () => {
    const { plan } = await lessonPlan(THREE_LEVELS, 'published')
    const [introduction, debrief] = plan.lessonOutline!
    const [group, questions] = introduction.items!
    const [itemOne, itemTwo] = group.items!

    // Reworded, reordered, added to and re-picked, at each level.
    const changed: Item[] = [
      { ...debrief, title: 'Wrap-up', teacherNote: 'Ask for questions.', resources: [VIDEO] },
      {
        ...introduction,
        body: 'Say hello twice.',
        teacherNote: '',
        resources: [VIDEO, CHART],
        items: [
          { ...questions, body: 'Any at all.', resources: [ANSWERS] },
          {
            ...group,
            title: 'Example group, reworded',
            teacherNote: 'Mention it twice.',
            resources: [CHART, ANSWERS],
            items: [
              { title: 'Find it first', teacherNote: 'Two minutes.' },
              { ...itemTwo, teacherNote: 'Hand out two sheets.', resources: [CHART, ANSWERS] },
              { ...itemOne, title: 'Then read it', resources: [CHART] },
            ],
          },
          { title: 'One more thing' },
        ],
      },
      { title: 'Next lesson' },
    ] as Item[]
    await save(plan.id, { lessonOutline: changed })
    const after = (await read(plan.id)).lessonOutline
    expect(wording(after)).toEqual([
      { title: 'Wrap-up', teacherNote: 'Ask for questions.', resources: [VIDEO] },
      {
        title: 'Introduction',
        body: 'Say hello twice.',
        resources: [VIDEO, CHART],
        items: [
          { title: 'Questions', body: 'Any at all.', resources: [ANSWERS] },
          {
            title: 'Example group, reworded',
            teacherNote: 'Mention it twice.',
            resources: [CHART, ANSWERS],
            items: [
              { title: 'Find it first', teacherNote: 'Two minutes.' },
              {
                title: 'Example item two',
                teacherNote: 'Hand out two sheets.',
                resources: [CHART, ANSWERS],
              },
              { title: 'Then read it', resources: [CHART] },
            ],
          },
          { title: 'One more thing' },
        ],
      },
      { title: 'Next lesson' },
    ])
    // A moved or reworded item is still the same row, and the two level-3 items swapped places.
    expect(itemAt(after, 1, 1).id).toBe(group.id)
    expect(itemAt(after, 1, 1, 1).id).toBe(itemTwo.id)
    expect(itemAt(after, 1, 1, 2).id).toBe(itemOne.id)

    // Removed, one at each level.
    const [, kept] = after!
    await save(plan.id, {
      lessonOutline: [
        {
          ...kept,
          items: [{ ...kept.items![1], items: [kept.items![1].items![2]] }, kept.items![2]],
        },
      ],
    })
    expect(wording((await read(plan.id)).lessonOutline)).toEqual([
      {
        title: 'Introduction',
        body: 'Say hello twice.',
        resources: [VIDEO, CHART],
        items: [
          {
            title: 'Example group, reworded',
            teacherNote: 'Mention it twice.',
            resources: [CHART, ANSWERS],
            items: [{ title: 'Then read it', resources: [CHART] }],
          },
          { title: 'One more thing' },
        ],
      },
    ])
  })

  it('does not let a course author change the tasks with it', async () => {
    const { plan } = await lessonPlan(THREE_LEVELS, 'published')
    const other = await payload.create({ collection: 'tasks', data: { name: 'Readbacks' } })
    expect(
      await refusal(
        save(plan.id, {
          lessonOutline: [{ title: 'Only this' }],
          tasks: [...plan.tasks!, { task: other.id }],
        }),
      ),
    ).toEqual([{ path: 'tasks', message: PLAN_STRUCTURE }])
    expect(wording((await read(plan.id)).lessonOutline)).toEqual(THREE_LEVELS)
  })
})

describe('a fourth level', () => {
  const withThirdLevelItems = (items: Item[]) => ({
    lessonOutline: [
      { title: 'Before' },
      { title: 'One', items: [{ title: 'Two', items: [{ title: 'Three', items }] }] },
    ],
  })

  it('is refused, naming the item', async () => {
    const { plan } = await lessonPlan([])
    expect(await refusal(save(plan.id, withThirdLevelItems([{ title: 'Four' }])))).toEqual([
      { path: 'lessonOutline.1.items.0.items.0.items', message: TOO_DEEP },
    ])
    expect((await read(plan.id)).lessonOutline).toEqual([])
  })

  it('is refused when the lesson plan is created', async () => {
    const { version } = await edition()
    expect(
      await refusal(
        payload.create({
          collection: 'lesson-plans',
          data: { courseVersion: version.id, ...withThirdLevelItems([{ title: 'Four' }]) } as never,
          ...asAuthor(),
        }),
      ),
    ).toEqual([{ path: 'lessonOutline.1.items.0.items.0.items', message: TOO_DEEP }])
  })

  it('saves when it is empty', async () => {
    const { plan } = await lessonPlan([])
    await save(plan.id, withThirdLevelItems([]))
    expect(wording((await read(plan.id)).lessonOutline)).toEqual([
      { title: 'Before' },
      { title: 'One', items: [{ title: 'Two', items: [{ title: 'Three' }] }] },
    ])
  })
})

describe('a pick that names no resource row', () => {
  const PICKING: Item[] = [
    {
      title: 'One',
      resources: [VIDEO, CHART, ANSWERS],
      items: [
        {
          title: 'Two',
          resources: [CHART],
          items: [{ title: 'Three', resources: [ANSWERS, CHART, VIDEO] }],
        },
      ],
    },
  ]
  const WITHOUT_CHART: Item[] = [
    {
      title: 'One',
      resources: [VIDEO, ANSWERS],
      items: [{ title: 'Two', items: [{ title: 'Three', resources: [ANSWERS, VIDEO] }] }],
    },
  ]

  it('is dropped at every level when a save removes the row, the rest kept in order', async () => {
    const { plan } = await lessonPlan(PICKING)
    const [, ...others] = plan.resources!
    await save(plan.id, { resources: others, lessonOutline: plan.lessonOutline })
    expect(wording((await read(plan.id)).lessonOutline)).toEqual(WITHOUT_CHART)
  })

  it('is dropped when the save that removes the row does not send the outline', async () => {
    const { plan } = await lessonPlan(PICKING)
    const [, ...others] = plan.resources!
    await save(plan.id, { resources: others })
    expect(wording((await read(plan.id)).lessonOutline)).toEqual(WITHOUT_CHART)
  })

  it('is dropped when someone else removed the row before this save', async () => {
    const { plan } = await lessonPlan(PICKING)
    const [, ...others] = plan.resources!
    await save(plan.id, { resources: others })
    await save(plan.id, { lessonOutline: plan.lessonOutline })
    expect(wording((await read(plan.id)).lessonOutline)).toEqual(WITHOUT_CHART)
  })

  it('is dropped when a save names an unknown id', async () => {
    const { plan } = await lessonPlan()
    await save(plan.id, {
      lessonOutline: [
        { title: 'One', items: [{ title: 'Two', resources: [VIDEO, UNKNOWN, CHART] }] },
      ],
    })
    expect(wording((await read(plan.id)).lessonOutline)).toEqual([
      { title: 'One', items: [{ title: 'Two', resources: [VIDEO, CHART] }] },
    ])
  })
})

describe('a lesson plan duplicated', () => {
  const duplicate = (id: string, user: User) =>
    payload.duplicate({
      collection: 'lesson-plans',
      id,
      user,
      overrideAccess: false,
      depth: 0,
    })

  /** Three levels of items, with picks at each, out of the resources' own order. */
  const PICKING: Item[] = [
    {
      title: 'One',
      resources: [VIDEO, CHART],
      items: [
        {
          title: 'Two',
          resources: [ANSWERS],
          items: [{ title: 'Three', resources: [CHART, ANSWERS, VIDEO] }],
        },
        { title: 'Unpicked' },
      ],
    },
  ]

  /** The outline with each pick as the title of the plan's own row it names. */
  const pickTitles = (plan: LessonPlan, items = wording(plan.lessonOutline)): Item[] =>
    items.map((item) => ({
      ...item,
      ...(item.resources
        ? {
            resources: item.resources.map(
              (id) => plan.resources!.find((row) => row.id === id)?.title ?? `unknown ${id}`,
            ),
          }
        : {}),
      ...(item.items ? { items: pickTitles(plan, item.items) } : {}),
    }))

  const PICKED_TITLES: Item[] = [
    {
      title: 'One',
      resources: ['Video', 'Chart'],
      items: [
        {
          title: 'Two',
          resources: ['Answers'],
          items: [{ title: 'Three', resources: ['Chart', 'Answers', 'Video'] }],
        },
        { title: 'Unpicked' },
      ],
    },
  ]

  it.each([
    ['a lead', () => lead],
    ['the Training Admin', () => admin],
  ])('by %s keeps every pick, naming its own resources', async (_, user) => {
    const { plan } = await lessonPlan(PICKING)
    const before = await read(plan.id)

    const copy = await read((await duplicate(plan.id, user())).id)

    expect(pickTitles(copy)).toEqual(PICKED_TITLES)
    expect(copy.resources!.map(({ title, teacherOnly }) => [title, teacherOnly])).toEqual([
      ['Chart', false],
      ['Answers', true],
      ['Video', false],
    ])
    for (const id of [...copy.resources!.map((row) => row.id!), ...picks(copy.lessonOutline)])
      expect([CHART, ANSWERS, VIDEO]).not.toContain(id)
    expect(await read(plan.id)).toEqual(before)
  })

  it('twice in a row gives each copy its own resources and picks', async () => {
    const { plan } = await lessonPlan(PICKING)
    const first = await read((await duplicate(plan.id, lead)).id)
    const second = await read((await duplicate(plan.id, lead)).id)

    expect(pickTitles(first)).toEqual(PICKED_TITLES)
    expect(pickTitles(second)).toEqual(PICKED_TITLES)
    const ids = [plan, first, second].flatMap((each) => each.resources!.map((row) => row.id))
    expect(new Set(ids).size).toBe(9)
  })

  it('drops a pick that names no row', async () => {
    const { plan } = await lessonPlan(PICKING)
    // Written below the save's own rule, which would drop it first.
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query(
      `update lesson_plans_lesson_outline set resources = $1::jsonb where _parent_id = $2`,
      [JSON.stringify([VIDEO, UNKNOWN, CHART]), plan.id],
    )
    expect(itemAt((await read(plan.id)).lessonOutline, 0).resources).toContain(UNKNOWN)

    expect(pickTitles(await read((await duplicate(plan.id, lead)).id))).toEqual(PICKED_TITLES)
  })

  it('leaves the picks alone in a later save of the same request, even when it was refused', async () => {
    const { plan } = await lessonPlan(PICKING)
    const [first, second, third] = plan.resources!
    const reordered = [second, third, first]

    for (const user of [author, lead]) {
      const req = await createLocalReq({ user: { ...user, collection: 'users' } }, payload)
      const duplicated = payload.duplicate({
        collection: 'lesson-plans',
        id: plan.id,
        overrideAccess: false,
        req,
      })
      if (user === author)
        await expect(duplicated).rejects.toThrow('You are not allowed to perform this action.')
      else await duplicated

      await payload.update({
        collection: 'lesson-plans',
        id: plan.id,
        data: { resources: reordered },
        overrideAccess: false,
        req,
      })
      expect(wording((await read(plan.id)).lessonOutline)).toEqual(PICKING)
      await save(plan.id, { resources: plan.resources })
    }
  })

  it('with no outline, or with no resources, is copied as it is', async () => {
    const { plan } = await lessonPlan([])
    const bare = await read((await duplicate(plan.id, lead)).id)
    expect(bare.lessonOutline).toEqual([])
    expect(bare.resources!.map(({ title }) => title)).toEqual(['Chart', 'Answers', 'Video'])

    await save(plan.id, { resources: [], lessonOutline: THREE_LEVELS })
    const unpicked = await read((await duplicate(plan.id, lead)).id)
    expect(unpicked.resources).toEqual([])
    expect(picks(unpicked.lessonOutline)).toEqual([])
    expect(rowIds(unpicked.lessonOutline)).toHaveLength(6)
  })
})

it('is copied when an edition is started, its picks naming the copied resources', async () => {
  const { course, plan } = await lessonPlan(THREE_LEVELS, 'published')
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
    where: { courseVersion: { equals: started.body.edition.id } },
    depth: 0,
  })

  const titles = new Map(copy.resources!.map(({ id, title }) => [id, title]))
  expect([...titles.values()]).toEqual(['Chart', 'Answers', 'Video'])
  // No row id, resource or item, is the original's.
  const originals = [...plan.resources!.map(({ id }) => id), ...rowIds(plan.lessonOutline)]
  for (const id of [...titles.keys(), ...rowIds(copy.lessonOutline)]) {
    expect(id).toMatch(/^[0-9a-f]{24}$/)
    expect(originals).not.toContain(id)
  }
  // Every pick is there, naming the copy's own row of the same title.
  expect(picks(copy.lessonOutline).map((id) => titles.get(id))).toEqual([
    'Chart',
    'Answers',
    'Answers',
    'Chart',
    'Chart',
  ])
  const named = (id: string) => copy.resources!.find(({ title }) => title === id)!.id!
  expect(wording(copy.lessonOutline)).toEqual([
    {
      title: 'Introduction',
      body: 'Say hello.\nSay what is next.',
      teacherNote: 'Keep it short.',
      resources: [named('Chart')],
      items: [
        {
          title: 'Example group',
          teacherNote: 'Mention the example.',
          resources: [named('Answers')],
          items: [
            { title: 'Example item one', resources: [named('Answers'), named('Chart')] },
            {
              title: 'Example item two',
              teacherNote: 'Hand out the sheet.',
              resources: [named('Chart')],
            },
          ],
        },
        { title: 'Questions' },
      ],
    },
    { title: 'Debrief' },
  ])

  const after = await read(plan.id)
  expect(after.lessonOutline).toEqual(plan.lessonOutline)
  expect(after.resources).toEqual(plan.resources)
})
