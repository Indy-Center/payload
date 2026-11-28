import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import * as migration from '@/migrations/20261128_213009_lesson_outline'
import { resetDatabase, testPayload } from './helpers'

/**
 * The migration that adds the lesson outline (decision 0078), run over lesson plans saved before
 * it: its tables are taken away, as they were then, and it makes them again.
 */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const args = () => ({
  db: (payload.db as unknown as PostgresAdapter).drizzle,
  payload,
  req: {} as PayloadRequest,
})

const tables = async () => {
  const { rows } = await (payload.db as unknown as PostgresAdapter).pool.query<{ table: string }>(
    `select tablename as table from pg_tables
     where schemaname = 'public' and tablename like 'lesson_plans_lesson_outline%' order by 1`,
  )
  return rows.map((row) => row.table)
}

it('leaves each existing lesson plan with an empty outline, its resources unchanged', async () => {
  const course = await payload.create({
    collection: 'courses',
    data: { code: 'X-TWR', title: 'Example Tower' },
  })
  const version = await payload.create({
    collection: 'course-versions',
    data: { course: course.id, number: 1, status: 'draft' },
  })
  const plan = (code: string, resources: { title: string; url: string }[] = []) =>
    payload.create({
      collection: 'lesson-plans',
      data: { courseVersion: version.id, code, resources },
      depth: 0,
    })
  const before = [
    await plan('X-TWR-1', [{ title: 'Chart', url: 'https://example.com/chart' }]),
    await plan('X-TWR-2'),
  ]

  await migration.down(args())
  let without: string[]
  try {
    without = await tables()
  } finally {
    // Whatever happens, later tests find the tables again.
    await migration.up(args())
  }
  expect(without).toEqual([])
  expect(await tables()).toEqual([
    'lesson_plans_lesson_outline',
    'lesson_plans_lesson_outline_items',
    'lesson_plans_lesson_outline_items_items',
  ])

  const read = (id: string) => payload.findByID({ collection: 'lesson-plans', id, depth: 0 })
  for (const saved of before) {
    const after = await read(saved.id)
    expect(after.lessonOutline).toEqual([])
    expect(after.resources).toEqual(saved.resources)
  }

  // An outline saves into the tables it made, three levels deep.
  await payload.update({
    collection: 'lesson-plans',
    id: before[0].id,
    data: {
      lessonOutline: [{ title: 'One', items: [{ title: 'Two', items: [{ title: 'Three' }] }] }],
    },
  })
  expect((await read(before[0].id)).lessonOutline).toMatchObject([
    { title: 'One', items: [{ title: 'Two', items: [{ title: 'Three' }] }] },
  ])
})
