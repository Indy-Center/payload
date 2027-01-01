import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/**
 * An airport's scenery rows (payload decision 0007): whom a row names, the simulators it is for,
 * and what a save refuses or clears. These saves skip access.
 */

let payload: Payload
let simulator: string
let partner: string

const makeSimulator = async (slug: string) =>
  (
    await payload.create({
      collection: 'simulators',
      data: { name: `Example ${slug}`, shortName: slug, slug, order: 0 },
    })
  ).id

const makePartner = async (name: string) => {
  const category = await payload.create({
    collection: 'partner-categories',
    data: { name: `${name} category`, blurb: 'Made-up blurb' },
  })
  return (
    await payload.create({ collection: 'partners', data: { name, category: category.id } as never })
  ).id
}

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  simulator = await makeSimulator('example-sim')
  partner = await makePartner('Example Scenery Shop')
})

const row = (more: Record<string, unknown> = {}) => ({
  simulators: [simulator],
  title: 'Example Field scenery',
  url: 'https://example.com/scenery',
  type: 'freeware',
  ...more,
})

const create = (...scenery: unknown[]): Promise<Airport> =>
  payload.create({
    collection: 'airports',
    data: { faa: 'XX1', scenery } as never,
    depth: 0,
  })

const update = (id: string, ...scenery: unknown[]): Promise<Airport> =>
  payload.update({ collection: 'airports', id, data: { scenery } as never, depth: 0 })

const REQUIRED = 'This field is required.'
const NOT_BOTH = 'Give a developer or a partner, not both.'

/** The one row as it is read back, whom it names only. */
async function named(id: string) {
  const airport = await payload.findByID({ collection: 'airports', id, depth: 0 })
  const [{ by, developer, partner }] = airport.scenery ?? []
  return { by, developer: developer ?? null, partner: partner ?? null }
}

describe('a scenery row', () => {
  it('needs a simulator, a title, an address and a type', async () => {
    expect(await invalid(create(row({ simulators: [] })))).toEqual([REQUIRED])
    expect(await invalid(create(row({ title: '' })))).toEqual([REQUIRED])
    expect(await invalid(create(row({ url: '' })))).toEqual([REQUIRED])
    expect(await invalid(create(row({ type: null })))).toEqual([REQUIRED])
  })

  it('takes only an https address', async () => {
    expect(await invalid(create(row({ url: 'http://example.com/scenery' })))).toEqual([
      'Links start with https://.',
    ])
  })

  it('is one of at most twenty, with a credit of up to 100 characters', async () => {
    expect(await invalid(create(...Array.from({ length: 21 }, () => row())))).toEqual([
      'This field requires no more than 20 Rows.',
    ])
    expect(await invalid(create(row({ credit: 'x'.repeat(101) })))).toEqual([
      'This value must be shorter than the max length of 100 characters.',
    ])
  })
})

describe('whom a scenery row names', () => {
  it('is nobody unless chosen', async () => {
    const { id } = await create(row())
    expect(await named(id)).toEqual({ by: 'none', developer: null, partner: null })
  })

  it('needs the developer or the partner it is by', async () => {
    expect(await invalid(create(row({ by: 'developer' })))).toEqual([REQUIRED])
    expect(await invalid(create(row({ by: 'partner' })))).toEqual([REQUIRED])
    expect(await invalid(create(row({ by: 'developer', developer: 'x'.repeat(101) })))).toEqual([
      'This value must be shorter than the max length of 100 characters.',
    ])
  })

  it.each(['none', 'developer', 'partner'])(
    'refuses a developer and a partner sent together, by %s',
    async (by) => {
      expect(await invalid(create(row({ by, developer: 'Example Dev', partner })))).toEqual([
        NOT_BOTH,
      ])
    },
  )

  it('clears the developer when a saved row is changed to a partner', async () => {
    const saved = await create(row({ by: 'developer', developer: 'Example Dev' }))
    const [stored] = saved.scenery ?? []
    // As the API sends it, without the developer; the stored one must not come back.
    await update(saved.id, row({ id: stored.id, by: 'partner', partner }))
    expect(await named(saved.id)).toEqual({ by: 'partner', developer: null, partner })
  })

  it('clears a saved developer still sent beside the new partner, and the reverse', async () => {
    const saved = await create(row({ by: 'developer', developer: 'Example Dev' }))
    const [{ id }] = saved.scenery ?? []
    await update(saved.id, row({ id, by: 'partner', developer: 'Example Dev', partner }))
    expect(await named(saved.id)).toEqual({ by: 'partner', developer: null, partner })
    await update(saved.id, row({ id, by: 'developer', developer: 'Another Dev', partner }))
    expect(await named(saved.id)).toEqual({
      by: 'developer',
      developer: 'Another Dev',
      partner: null,
    })
  })

  it('clears both when it names nobody', async () => {
    const saved = await create(row({ by: 'partner', partner }))
    const [{ id }] = saved.scenery ?? []
    await update(saved.id, row({ id, by: 'none' }))
    expect(await named(saved.id)).toEqual({ by: 'none', developer: null, partner: null })
    const unasked = await payload.create({
      collection: 'airports',
      data: { faa: 'XX2', scenery: [row({ developer: 'Example Dev' })] } as never,
    })
    expect(await named(unasked.id)).toEqual({ by: 'none', developer: null, partner: null })
  })

  it('refuses a changed developer sent with a new partner', async () => {
    const saved = await create(row({ by: 'developer', developer: 'Example Dev' }))
    const [{ id }] = saved.scenery ?? []
    expect(
      await invalid(
        update(saved.id, row({ id, by: 'partner', developer: 'Another Dev', partner })),
      ),
    ).toEqual([NOT_BOTH])
  })
})

describe('a scenery row whose partner was deleted', () => {
  /** An airport with one row by the partner, which is then deleted. */
  async function orphaned() {
    const saved = await create(row({ by: 'partner', partner }))
    await payload.delete({ collection: 'partners', id: partner })
    expect(await named(saved.id)).toEqual({ by: 'partner', developer: null, partner: null })
    return { id: saved.id, rowId: saved.scenery![0].id! }
  }

  it("does not block a routing editor's save, and is kept as it was", async () => {
    const { id } = await orphaned()
    const before = (await payload.findByID({ collection: 'airports', id, depth: 0 })).scenery
    const user = await payload.create({
      collection: 'users',
      data: {
        email: 'routing@example.com',
        password: 'example-password',
        roles: ['routing:editor'],
        artccs: ['ZID'],
      },
    })

    const saved = await payload.update({
      collection: 'airports',
      id,
      data: { name: 'Renamed Field' },
      depth: 0,
      user,
      overrideAccess: false,
    })

    expect(saved.name).toBe('Renamed Field')
    expect((await payload.findByID({ collection: 'airports', id, depth: 0 })).scenery).toEqual(
      before,
    )
  })

  it('can be sent back as it is, and repaired', async () => {
    const { id, rowId } = await orphaned()
    await update(id, row({ id: rowId, by: 'partner', partner: null, title: 'Renamed scenery' }))
    expect(await named(id)).toEqual({ by: 'partner', developer: null, partner: null })
    await update(id, row({ id: rowId, by: 'developer', developer: 'Example Dev' }))
    expect(await named(id)).toEqual({ by: 'developer', developer: 'Example Dev', partner: null })
  })

  it('lets no other row be by a partner with none', async () => {
    const { id, rowId } = await orphaned()
    expect(
      await invalid(update(id, row({ id: rowId, by: 'partner' }), row({ by: 'partner' }))),
    ).toEqual([REQUIRED])
  })
})

describe('a saved scenery row', () => {
  it.each<[string, Record<string, string>]>([
    ['nobody', {}],
    ['a developer', { by: 'developer', developer: 'Example Dev' }],
    ['a partner', { by: 'partner' }],
  ])('by %s is not changed to a partner with none', async (_, was) => {
    const saved = await create(row({ ...was, ...(was.by === 'partner' && { partner }) }))
    const [{ id }] = saved.scenery ?? []
    expect(await invalid(update(saved.id, row({ id, by: 'partner', partner: null })))).toEqual([
      REQUIRED,
    ])
  })
})

describe("a scenery row's simulators", () => {
  it('leave a retired one out of new picks, and keep it where it was picked', async () => {
    const retired = await makeSimulator('example-old-sim')
    const saved = await create(row({ simulators: [retired] }))
    const [{ id }] = saved.scenery ?? []
    await payload.update({
      collection: 'simulators',
      id: retired,
      data: { retired: true },
    })

    const kept = await update(saved.id, row({ id, simulators: [retired, simulator] }))
    expect(kept.scenery?.[0].simulators).toEqual([retired, simulator])

    const refusal = [`This field has the following invalid selections: ${JSON.stringify(retired)},`]
    const trimmed = async (promise: Promise<unknown>) =>
      (await invalid(promise)).map((message) => message.replace(/\s+/g, ' ').trim())
    // Another row of the same airport is a new pick.
    expect(
      await trimmed(
        update(saved.id, row({ id, simulators: [retired] }), row({ simulators: [retired] })),
      ),
    ).toEqual(refusal)
    expect(
      await trimmed(
        payload.create({
          collection: 'airports',
          data: { faa: 'XX2', scenery: [row({ simulators: [retired] })] } as never,
        }),
      ),
    ).toEqual(refusal)
  })
})
