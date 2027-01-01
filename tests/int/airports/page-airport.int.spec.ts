import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from '@payloadcms/db-postgres'
import { APIError, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Airport, AirportPage, User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { listOf, stubList, type MadeUpRow } from '../routing/ourairports'

/** What an airport's pages ask of the airport (payload decision 0007). */

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  stubList(listOf([]))
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: {
      email: 'routing@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const airport = (data: Record<string, unknown>): Promise<Airport> =>
  payload.create({ collection: 'airports', data: data as never, depth: 0 })
const page = (on: Airport, slug: string, status = 'draft'): Promise<AirportPage> =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: on.id, title: 'Example page', slug, _status: status } as never,
    depth: 0,
  })
const saveDraft = (id: string, data: Partial<AirportPage>) =>
  payload.update({ collection: 'airport-pages', id, data, draft: true })
/** An edit of the airport's form, by a routing editor. */
const edit = (id: string, data: Partial<Airport>) =>
  payload.update({ collection: 'airports', id, data, user: editor, overrideAccess: false })

describe('deleting an airport', () => {
  const remove = (id: string) =>
    payload.delete({ collection: 'airports', id, user: editor, overrideAccess: false })
  const refusal = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      if (error instanceof APIError) return error.message
      throw error
    }
    throw new Error('Expected the delete to be refused')
  }

  it('is refused while it has pages, draft or published, and allowed once they are gone', async () => {
    const field = await airport({ icao: 'KXXA', faa: 'XX1' })
    await page(await airport({ faa: 'XX2' }), 'elsewhere')
    const draft = await page(field, 'draft')
    const published = await page(field, 'published', 'published')
    await saveDraft(published.id, { title: 'Newer' })

    expect(await refusal(remove(field.id))).toBe('KXXA has 2 pages. Delete or move them first.')
    await payload.delete({ collection: 'airport-pages', id: published.id })
    expect(await refusal(remove(field.id))).toBe('KXXA has 1 pages. Delete or move them first.')
    await payload.delete({ collection: 'airport-pages', id: draft.id })
    await remove(field.id)
    expect((await payload.count({ collection: 'airports' })).totalDocs).toBe(1)
  })

  it('is still refused for its routes', async () => {
    const field = await airport({ faa: 'XX1' })
    await payload.create({
      collection: 'adars',
      data: {
        source: 'manual',
        artcc: 'ZID',
        routeString: '..ZZAAA.',
        lowerAltitude: 0,
        upperAltitude: 99900,
        departures: [field.id],
        arrivals: [field.id],
        order: 1,
      },
    })
    expect(await refusal(remove(field.id))).toBe(
      'XX1 is used by 1 route. Remove it from them first.',
    )
  })
})

/** Every stored row of the pages and their versions, with the transaction that last wrote each. */
async function rows() {
  const { drizzle } = payload.db as unknown as {
    drizzle: { execute: (query: unknown) => Promise<{ rows: Record<string, unknown>[] }> }
  }
  const found = await drizzle.execute(sql`
    SELECT id, updated_at, xmin::text FROM airport_pages
    UNION ALL SELECT id, updated_at, xmin::text FROM _airport_pages_v
    ORDER BY id`)
  return found.rows
}

/** The path readers have, the newest draft's, and those of the versions kept, newest first. */
async function paths(id: string) {
  const read = async (draft: boolean) =>
    (await payload.findByID({ collection: 'airport-pages', id, depth: 0, draft })).path
  const { docs } = await payload.findVersions({
    collection: 'airport-pages',
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    depth: 0,
  })
  return {
    published: await read(false),
    draft: await read(true),
    kept: docs.map(({ version }) => `${version.path} ${version._status}`),
  }
}

/** A page published twice, with a newer draft that has another slug. */
async function pageWithDraft(on: Airport) {
  const { id } = await page(on, 'first', 'published')
  await payload.update({
    collection: 'airport-pages',
    id,
    data: { slug: 'second', _status: 'published' },
  })
  await saveDraft(id, { slug: 'third' })
  return id
}

const at = (faa: string) => ({
  published: `/pilots/${faa}/second`,
  draft: `/pilots/${faa}/third`,
  kept: [
    `/pilots/${faa}/third draft`,
    `/pilots/${faa}/second published`,
    `/pilots/${faa}/first published`,
  ],
})

describe("the pages' paths, when the airport's FAA identifier changes", () => {
  it('follow a change made by hand, each version from its own slug', async () => {
    const field = await airport({ faa: 'XX1' })
    const other = await airport({ faa: 'XX2' })
    const id = await pageWithDraft(field)
    const elsewhere = await pageWithDraft(other)
    expect(await paths(id)).toEqual(at('xx1'))

    await edit(field.id, { faa: ' xx3 ' })

    expect(await paths(id)).toEqual(at('xx3'))
    expect(await paths(elsewhere)).toEqual(at('xx2'))
  })

  it('follow when the save asks for none of the airport back', async () => {
    const field = await airport({ faa: 'XX1' })
    const id = await pageWithDraft(field)
    await payload.update({
      collection: 'airports',
      id: field.id,
      data: { faa: 'XX3' },
      select: { name: true },
    })
    expect(await paths(id)).toEqual(at('xx3'))
  })

  it('stay as they were when it has none, and follow the next it is given', async () => {
    const field = await airport({ icao: 'KXXA', faa: 'XX1' })
    const id = await pageWithDraft(field)
    await edit(field.id, { faa: null })
    expect(await paths(id)).toEqual(at('xx1'))
    await edit(field.id, { faa: 'XX3' })
    expect(await paths(id)).toEqual(at('xx3'))
  })

  it('leave the pages alone when something else changes', async () => {
    const field = await airport({ faa: 'XX1' })
    await pageWithDraft(field)
    const before = await rows()
    await edit(field.id, { faa: 'XX1', name: 'Example' })
    expect(await rows()).toEqual(before)
  })
})

describe('the adaptation upload', () => {
  const fixture = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '../routing/fixtures/airport-first.xml',
  )
  async function upload() {
    const formData = new FormData()
    formData.append('Airport.xml', new File([await readFile(fixture, 'utf8')], 'Airport.xml'))
    const { status } = await callEndpoint(payload, '/routing/adaptation-upload', {
      method: 'post',
      token: null,
      user: editor,
      formData,
    })
    expect(status).toBe(200)
  }

  it("rewrites the paths of an airport whose FAA identifier it changes, and none it doesn't", async () => {
    // The file's I69 is matched on either identifier, and is not an ICAO one: it is stored as FAA.
    const field = await airport({ icao: 'I69', faa: 'XX1' })
    const id = await pageWithDraft(field)

    await upload()
    expect((await payload.findByID({ collection: 'airports', id: field.id })).faa).toBe('I69')
    expect(await paths(id)).toEqual(at('i69'))

    const before = await rows()
    await upload()
    expect(await rows()).toEqual(before)
  })

  it('writes no page when it moves an airport and keeps its identifier', async () => {
    const field = await airport({ faa: 'I69', latitude: 10, longitude: 10 })
    await pageWithDraft(field)
    const before = await rows()
    await upload()
    expect((await payload.findByID({ collection: 'airports', id: field.id })).artcc).toBe('ZID')
    expect(await rows()).toEqual(before)
  })

  it('rewrites them when the OurAirports lookup gives the airport an identifier again', async () => {
    const row: MadeUpRow = { ident: 'KIND', icao: 'KIND', local: 'XX3' }
    stubList(listOf([row]))
    const field = await airport({ icao: 'KIND', faa: 'XX1' })
    const id = await pageWithDraft(field)
    await edit(field.id, { faa: null })

    await upload()

    expect((await payload.findByID({ collection: 'airports', id: field.id })).faa).toBe('XX3')
    expect(await paths(id)).toEqual(at('xx3'))
  })
})
