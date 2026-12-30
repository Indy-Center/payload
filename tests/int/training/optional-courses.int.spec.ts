import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OptionalCourse, User } from '@/payload-types'
import {
  TOKEN as LIBRARY_TOKEN,
  callEndpoint,
  resetDatabase,
  testPayload,
} from '../courseware/helpers'

const TOKEN = 'test-training-token'
process.env.TRAINING_API_TOKEN = TOKEN

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(() => resetDatabase(payload))

const read = (token: string | null = TOKEN) =>
  callEndpoint(payload, '/training/optional-courses', { token })

type Data = Partial<Pick<OptionalCourse, 'description' | 'minimum'>> & {
  title: string
  url?: string
}

const create = ({ url = 'https://example.com/course', ...data }: Data, user?: User) =>
  payload.create({
    collection: 'optional-courses',
    data: { url, ...data },
    depth: 0,
    ...(user ? { user, overrideAccess: false } : {}),
  })

const update = (id: string, data: Partial<Data>) =>
  payload.update({ collection: 'optional-courses', id, data, depth: 0 })

const credential = (code: string, kind: 'certification' | 'endorsement', extra: object = {}) =>
  payload.create({
    collection: 'credentials',
    data: {
      code,
      kind,
      name: `Example ${code}`,
      ...(kind === 'certification' ? { rank: 1 } : {}),
      ...extra,
    },
  })

const deleteCredential = (id: string) => payload.delete({ collection: 'credentials', id })

const titles = async () =>
  ((await read()).body.courses as { title: string }[]).map((course) => course.title)

const account = (email: string, roles: User['roles']) =>
  payload.create({ collection: 'users', data: { email, password: 'example-password', roles } })

/** The messages a person sees on a refused save. */
const refusal = async (saving: Promise<unknown>): Promise<string[]> => {
  const error = await saving.then(
    () => {
      throw new Error('The save was not refused.')
    },
    (error) => error,
  )
  return error.data.errors.map((one: { message: string }) => one.message)
}

describe('GET /api/training/optional-courses', () => {
  it('refuses a missing or wrong token', async () => {
    for (const token of [null, 'wrong', LIBRARY_TOKEN]) {
      expect(await read(token)).toEqual({ status: 401, body: { error: 'Unauthorized' } })
    }
  })

  it('returns no courses before any are saved', async () => {
    expect(await read()).toEqual({ status: 200, body: { courses: [] } })
  })

  it('returns every course by title, A to Z, and nothing but what is served', async () => {
    const certification = await credential('X-EX', 'certification')
    // Created neither A to Z nor its reverse. The lower-case title keeps its place by letter.
    await create({ title: 'Example ramp course', url: 'https://example.com/ramp' })
    await create({
      title: 'example flow course',
      description: 'For a made-up desk.\nSecond line.',
      url: 'https://example.com/flow',
      minimum: certification.id,
    })
    await create({ title: 'Example tower course', url: 'https://example.com/tower' })

    expect(await read()).toEqual({
      status: 200,
      body: {
        courses: [
          {
            title: 'example flow course',
            description: 'For a made-up desk.\nSecond line.',
            url: 'https://example.com/flow',
            minimum: 'X-EX',
          },
          {
            title: 'Example ramp course',
            description: null,
            url: 'https://example.com/ramp',
            minimum: null,
          },
          {
            title: 'Example tower course',
            description: null,
            url: 'https://example.com/tower',
            minimum: null,
          },
        ],
      },
    })
  })

  it('returns a blank description as none', async () => {
    await create({ title: 'Example A', description: '' })
    await create({ title: 'Example B', description: '  \n ' })

    const { body } = await read()

    expect(body.courses.map((course: { description: unknown }) => course.description)).toEqual([
      null,
      null,
    ])
  })

  it("serves a retired credential's code", async () => {
    const certification = await credential('X-EX', 'certification')
    await create({ title: 'Example course', minimum: certification.id })
    await payload.update({
      collection: 'credentials',
      id: certification.id,
      data: { retired: true },
    })

    expect((await read()).body.courses[0].minimum).toBe('X-EX')
  })

  it('leaves out a course whose minimum certification has been deleted, even once saved again', async () => {
    const certification = await credential('X-EX', 'certification')
    const lost = await create({ title: 'Example lost', minimum: certification.id })
    await create({ title: 'Example open' })
    await deleteCredential(certification.id)

    expect(await titles()).toEqual(['Example open'])

    // A change to something else, and the form's save with its now empty minimum.
    await update(lost.id, { title: 'Example lost, renamed' })
    await update(lost.id, { minimum: null })

    expect(await titles()).toEqual(['Example open'])
  })

  it('serves such a course again once another certification is chosen, or then cleared', async () => {
    const old = await credential('X-EX', 'certification')
    const course = await create({ title: 'Example course', minimum: old.id })
    await deleteCredential(old.id)
    const next = await credential('Y-EX', 'certification')

    await update(course.id, { minimum: next.id })
    expect((await read()).body.courses[0].minimum).toBe('Y-EX')

    await update(course.id, { minimum: null })
    expect((await read()).body.courses[0].minimum).toBeNull()
  })

  it('keeps a duplicate of such a course out too', async () => {
    const certification = await credential('X-EX', 'certification')
    const course = await create({ title: 'Example course', minimum: certification.id })
    await deleteCredential(certification.id)

    await payload.duplicate({ collection: 'optional-courses', id: course.id })

    expect(await titles()).toEqual([])
  })
})

describe('saving an optional course', () => {
  it('lists courses by title when no order is asked for', async () => {
    for (const title of ['Example B', 'Example A', 'Example C']) await create({ title })

    const { docs } = await payload.find({ collection: 'optional-courses', depth: 0 })

    expect(docs.map((course) => course.title)).toEqual(['Example A', 'Example B', 'Example C'])
  })

  it('refuses an endorsement as the minimum', async () => {
    const endorsement = await credential('X-END', 'endorsement')

    expect(await refusal(create({ title: 'Example course', minimum: endorsement.id }))).toEqual([
      'Choose a certification, not an endorsement.',
    ])

    const course = await create({ title: 'Example course' })
    expect(await refusal(update(course.id, { minimum: endorsement.id }))).toEqual([
      'Choose a certification, not an endorsement.',
    ])
  })

  it('refuses a URL that is not https', async () => {
    for (const url of ['http://example.com', 'javascript:alert(1)', 'example.com/course']) {
      expect(await refusal(create({ title: 'Example course', url }))).toEqual([
        'Enter a web address starting with https://.',
      ])
    }
  })

  it('is for the Training Admin and the CMS admin alone', async () => {
    const admin = await account('admin@example.com', ['training:admin'])
    const cms = await account('cms@example.com', ['cms:admin'])
    const lead = await account('lead@example.com', ['training:lead'])
    const course = await create({ title: 'Example course' }, admin)
    const id = course.id
    const collection = 'optional-courses' as const

    expect(
      (await payload.find({ collection, user: cms, overrideAccess: false })).docs,
    ).toHaveLength(1)

    const asLead = { user: lead, overrideAccess: false }
    const refused = 'You are not allowed to perform this action.'
    await expect(payload.find({ collection, ...asLead })).rejects.toThrow(refused)
    await expect(create({ title: 'Example other' }, lead)).rejects.toThrow(refused)
    await expect(
      payload.update({ collection, id, data: { title: 'Changed' }, ...asLead }),
    ).rejects.toThrow(refused)
    await expect(payload.delete({ collection, id, ...asLead })).rejects.toThrow(refused)

    await payload.delete({ collection, id, user: admin, overrideAccess: false })
    expect(await titles()).toEqual([])
  })
})
