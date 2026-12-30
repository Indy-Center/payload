import type { Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport } from '@/payload-types'
import { testPayload } from '../courseware/helpers'
import { heading, paragraph, state, text } from '../courseware/lexical'
import { image, upload } from '../partners/helpers'
import {
  clear,
  draftPage,
  linksTo,
  makeAirport,
  makePage,
  NOT_FOUND,
  readPilots,
  uploadNode,
} from './helpers'

/** One page of an airport, as readers have it and as a preview (payload decision 0007). */

let payload: Payload
let airport: Airport

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await clear(payload)
  airport = await makeAirport(payload, { faa: 'XX1', name: 'Example Field' })
})

afterAll(() => clear(payload))

const read = async (path: string) => {
  const { status, body } = await readPilots(payload, `airports/${path}`)
  return { status, body }
}
const words = (value: string) => state([paragraph([text(value)])])

const publish = (id: string, data: Record<string, unknown>) =>
  payload.update({
    collection: 'airport-pages',
    id,
    data: { ...data, _status: 'published' },
    depth: 0,
  })

describe('GET /api/pilots/airports/:faa/pages/:slug', () => {
  it('gives the published page, whatever the case of the airport’s code', async () => {
    const page = await makePage(payload, airport, {
      title: 'Example page',
      summary: 'Made-up summary.',
      body: words('Made-up words.'),
    })

    const expected = {
      status: 200,
      body: {
        title: 'Example page',
        slug: 'example-page',
        summary: 'Made-up summary.',
        path: '/pilots/xx1/example-page',
        airport: { faa: 'XX1', name: 'Example Field', path: '/pilots/xx1' },
        body: words('Made-up words.'),
        publishedAt: page.updatedAt,
        draft: false,
      },
    }
    expect(await read('XX1/pages/example-page')).toEqual(expected)
    expect(await read('xx1/pages/example-page')).toEqual(expected)
    // With no newer draft, a preview is the same page.
    expect(await read('XX1/pages/example-page?preview=true')).toEqual(expected)
  })

  it('gives an empty page empty text and no body', async () => {
    const { id } = await makeAirport(payload, { faa: 'XX2' })
    await makePage(payload, { ...airport, id }, { title: 'Bare', body: state([paragraph([])]) })

    const { body } = await read('XX2/pages/bare')
    expect(body).toMatchObject({ summary: '', body: null, airport: { faa: 'XX2', name: '' } })
  })

  it('gives a page that is only a draft in a preview alone', async () => {
    await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })

    expect(await read('XX1/pages/draft-only')).toEqual(NOT_FOUND)
    for (const other of ['false', '1', ''])
      expect(await read(`XX1/pages/draft-only?preview=${other}`)).toEqual(NOT_FOUND)
    const { status, body } = await read('XX1/pages/draft-only?preview=true')
    expect(status).toBe(200)
    expect(body).toMatchObject({ title: 'Draft only', draft: true, publishedAt: null })
  })

  it('gives a published page to readers and its newer draft to a preview', async () => {
    const page = await makePage(payload, airport, { title: 'Example page', body: words('Old.') })
    await draftPage(payload, page.id, { title: 'Reworded', body: words('New.') })

    expect((await read('XX1/pages/example-page')).body).toMatchObject({
      title: 'Example page',
      body: words('Old.'),
      draft: false,
      publishedAt: page.updatedAt,
    })
    expect((await read('XX1/pages/example-page?preview=true')).body).toMatchObject({
      title: 'Reworded',
      body: words('New.'),
      draft: true,
      publishedAt: null,
    })

    const { updatedAt } = await publish(page.id, { title: 'Reworded', body: words('New.') })
    for (const query of ['', '?preview=true'])
      expect((await read(`XX1/pages/example-page${query}`)).body).toMatchObject({
        title: 'Reworded',
        draft: false,
        publishedAt: updatedAt,
      })
  })

  it('previews a draft with another slug at both, and readers keep the published one', async () => {
    const page = await makePage(payload, airport, { title: 'Example page' })
    await draftPage(payload, page.id, { slug: 'moved' })

    expect((await read('XX1/pages/example-page')).status).toBe(200)
    expect(await read('XX1/pages/moved')).toEqual(NOT_FOUND)
    for (const slug of ['example-page', 'moved'])
      expect((await read(`XX1/pages/${slug}?preview=true`)).body, slug).toMatchObject({
        slug: 'moved',
        path: '/pilots/xx1/moved',
        draft: true,
      })
  })

  it('previews the page that has a slug now, not one whose earlier draft had it', async () => {
    const renamed = await makePage(payload, airport, { title: 'First', _status: 'draft' })
    await draftPage(payload, renamed.id, { slug: 'renamed' })
    expect(await read('XX1/pages/first?preview=true')).toEqual(NOT_FOUND)

    await makePage(payload, airport, { title: 'Second', slug: 'first', _status: 'draft' })
    expect((await read('XX1/pages/first?preview=true')).body.title).toBe('Second')
  })

  it('gives an unpublished page in a preview alone', async () => {
    const page = await makePage(payload, airport, { title: 'Example page' })
    await payload.update({
      collection: 'airport-pages',
      id: page.id,
      data: { _status: 'draft' },
      depth: 0,
    })

    expect(await read('XX1/pages/example-page')).toEqual(NOT_FOUND)
    expect((await read('XX1/pages/example-page?preview=true')).body).toMatchObject({
      draft: true,
      publishedAt: null,
    })
  })

  it('answers 404 for a page of another airport, of a hidden one, and an unknown one', async () => {
    const other = await makeAirport(payload, { faa: 'XX2' })
    const hidden = await makeAirport(payload, { faa: 'XX3', showToPilots: false })
    await makePage(payload, other, { title: 'Elsewhere' })
    await makePage(payload, hidden, { title: 'Hidden' })

    for (const path of [
      'XX1/pages/elsewhere',
      'XX3/pages/hidden',
      'XX1/pages/no-such-page',
      'XX9/pages/elsewhere',
    ])
      for (const query of ['', '?preview=true'])
        expect(await read(path + query), path + query).toEqual(NOT_FOUND)
  })
})

describe('a page’s body', () => {
  it('links to published pages by path and title, and leaves the words of other links', async () => {
    const target = await makePage(payload, airport, { title: 'Published page' })
    const draft = await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })
    await makePage(payload, airport, {
      title: 'Example page',
      body: linksTo({ first: target, second: draft }),
    })

    const [{ children }] = (await read('XX1/pages/example-page')).body.body.root.children
    expect(children[0].fields.doc).toEqual({
      relationTo: 'airport-pages',
      value: { path: '/pilots/xx1/published-page', title: 'Published page' },
    })
    expect(children[1]).toEqual(text('second'))
  })

  it('links from a preview to published pages alone', async () => {
    const target = await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })
    await makePage(payload, airport, {
      title: 'Example page',
      body: linksTo({ words: target }),
      _status: 'draft',
    })

    const { body } = await read('XX1/pages/example-page?preview=true')
    expect(body.body).toEqual(words('words'))
  })

  it('leaves out a picture that was deleted, and is null when nothing else is in it', async () => {
    const media = await upload(payload, await image(20, 10))
    const rest = heading('h2', 'Made-up heading')
    await makePage(payload, airport, {
      title: 'Example page',
      body: state([uploadNode(media.id), rest]),
    })
    await makePage(payload, airport, { title: 'Only it', body: state([uploadNode(media.id)]) })
    await payload.delete({ collection: 'media', id: media.id })

    expect((await read('XX1/pages/example-page')).body.body).toEqual(state([rest]))
    expect((await read('XX1/pages/only-it')).body.body).toBeNull()
  })
})
