import { createLocalReq, sanitizeConfig, type Field, type Payload, type Where } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pageDefinition } from '@/page-collections/definition'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The page definition on its own (payload decision 0007): it can be used without drafts, by a
 * collection that keeps none. Its rules on a real collection are in the airport pages' tests.
 */

let payload: Payload

const TAKEN = 'This made-up book already has that slug.'
const definition = (drafts: boolean, among: () => Where | null = () => null) =>
  pageDefinition({ drafts, slug: { among, taken: TAKEN } })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const names = (fields: Field[]) => fields.map((field) => ('name' in field ? field.name : null))

/** A made-up collection of pages, as Payload understands it. */
async function collection(drafts: boolean) {
  const { fields, settings } = definition(drafts)
  const config = await sanitizeConfig({
    secret: 'made-up',
    db: payload.config.db,
    editor: payload.config.editor as never,
    collections: [
      { slug: 'users', auth: true, fields: [] },
      { slug: 'media', upload: true, fields: [] },
      { slug: 'airport-pages', fields: [] },
      { slug: 'book-pages', fields: [] },
      { slug: 'made-up-pages', fields, ...settings },
    ] as never,
  })
  return config.collections.find(({ slug }) => slug === ('made-up-pages' as string))!
}

describe('a collection of pages', () => {
  it('has the page fields, with no airport among them', () => {
    expect(names(definition(true).fields)).toEqual(['title', 'slug', 'summary', 'body'])
    expect(names(definition(false).fields)).toEqual(['title', 'slug', 'summary', 'body'])
  })

  it('keeps drafts, checked as a published page is, and saves none by itself', async () => {
    const pages = await collection(true)
    expect(pages.versions?.drafts).toEqual({ validate: true })
    expect(names(pages.fields)).toContain('_status')
    expect(pages.admin.useAsTitle).toBe('title')
  })

  it('can keep no versions at all', async () => {
    const pages = await collection(false)
    expect(pages.versions).toBeUndefined()
    expect(names(pages.fields)).not.toContain('_status')
    expect(pages.admin.useAsTitle).toBe('title')
  })
})

describe("a slug's uniqueness without drafts", () => {
  it('is looked up among the pages the collection names, the page itself left out', async () => {
    // Simulators stand in for pages: they have a slug and no versions.
    const stored = await payload.create({
      collection: 'simulators',
      data: { name: 'Example', shortName: 'Example', slug: 'example-page', order: 3 },
    })
    const req = await createLocalReq({}, payload)
    const check = (order: number, id?: string) => {
      const { fields } = definition(false, () => ({ order: { equals: order } }))
      const slug = fields.find((field) => 'name' in field && field.name === 'slug') as unknown as {
        validate: (value: string, options: unknown) => Promise<string | true>
      }
      return slug.validate('example-page', {
        collectionSlug: 'simulators',
        data: { title: 'Example page' },
        operation: id ? 'update' : 'create',
        id,
        req,
      })
    }
    expect(await check(3)).toBe(TAKEN)
    expect(await check(4)).toBe(true)
    expect(await check(3, stored.id)).toBe(true)
  })
})
