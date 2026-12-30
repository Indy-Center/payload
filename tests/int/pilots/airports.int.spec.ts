import type { Payload } from 'payload'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Media } from '@/payload-types'
import { testPayload } from '../courseware/helpers'
import { cell, link, paragraph, row, state, text } from '../courseware/lexical'
import { image, svg, upload } from '../partners/helpers'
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

/** The airports the library reads for pilots (payload decision 0007). */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(() => clear(payload))

afterAll(() => clear(payload))

const list = async () => (await readPilots(payload, 'airports')).body.airports
const one = async (faa: string) => (await readPilots(payload, `airports/${faa}`)).body

const picture = async (alt: string) => upload(payload, await image(500, 250), alt)

/** A 500×250 picture as the library gets it: the copies Payload made of it are those smaller. */
const served = (media: Media) => ({
  url: media.url,
  alt: media.alt,
  width: 500,
  height: 250,
  sizes: {
    logo: { url: media.sizes!.logo!.url, width: 256, height: 128 },
    thumbnail: { url: media.sizes!.thumbnail!.url, width: 400, height: 200 },
  },
})

const simulator = async (slug: string, order: number, more: Record<string, unknown> = {}) =>
  (
    await payload.create({
      collection: 'simulators',
      data: { name: `Example ${slug}`, shortName: slug, slug, order, ...more },
    })
  ).id

const partner = async (name: string, data: Record<string, unknown> = {}) => {
  const category = await payload.create({
    collection: 'partner-categories',
    data: { name: `${name} category`, blurb: 'Made-up blurb' },
  })
  return (
    await payload.create({
      collection: 'partners',
      data: { name, category: category.id, ...data } as never,
    })
  ).id
}

/** What publishing a partner needs. */
const published = (logo: string) => ({
  status: 'published',
  logo,
  tagline: 'Made-up tagline',
  description: 'Made-up description',
  callsToAction: [{ label: 'Visit', url: 'https://example.com' }],
})

describe('GET /api/pilots/airports', () => {
  it('lists the shown airports by FAA identifier, and no others', async () => {
    await makeAirport(payload, { faa: 'XX3' })
    await makeAirport(payload, { faa: 'XX1' })
    await makeAirport(payload, { faa: '9X2' })
    await makeAirport(payload, { faa: 'XX2', showToPilots: false })
    // Shown, then left without an identifier by a write that runs no check.
    const { id } = await makeAirport(payload, { faa: 'XX4', icao: 'KXXD' })
    await payload.db.updateOne({ collection: 'airports', id, data: { faa: null } })

    expect((await list()).map(({ faa }: { faa: string }) => faa)).toEqual(['9X2', 'XX1', 'XX3'])
  })

  it('gives each its summary, with the first of its images', async () => {
    const [first, second] = [await picture('Example tower'), await picture('Example ramp')]
    await makeAirport(payload, {
      faa: 'XX1',
      icao: 'KXXA',
      iata: 'XXA',
      name: 'Example Field',
      city: 'Exampleton',
      state: 'IN',
      description: 'A made-up airport.',
      images: [{ image: first.id, caption: 'Made-up caption' }, { image: second.id }],
    })

    expect(await list()).toEqual([
      {
        faa: 'XX1',
        icao: 'KXXA',
        name: 'Example Field',
        city: 'Exampleton',
        state: 'IN',
        description: 'A made-up airport.',
        image: served(first),
        path: '/pilots/xx1',
      },
    ])
  })

  it('gives an airport with nothing filled in empty text and no image', async () => {
    await makeAirport(payload, { faa: 'XX1' })

    expect(await list()).toEqual([
      {
        faa: 'XX1',
        icao: null,
        name: '',
        city: '',
        state: '',
        description: '',
        image: null,
        path: '/pilots/xx1',
      },
    ])
  })
})

describe('GET /api/pilots/airports/:faa', () => {
  it('gives everything an airport tells pilots', async () => {
    const [tower, ramp, scene] = [
      await picture('Example tower'),
      await picture('Example ramp'),
      await picture('Example scenery'),
    ]
    const sim = await simulator('example-sim', 1)
    const airport = await makeAirport(payload, {
      faa: 'XX1',
      icao: 'KXXA',
      iata: 'XXA',
      name: 'Example Field',
      city: 'Exampleton',
      state: 'IN',
      latitude: 39.5,
      longitude: -86.25,
      description: 'A made-up airport.',
      history: state([paragraph([text('Opened in a made-up year.')])]),
      editors: ['9000001'],
      images: [
        { image: ramp.id },
        { image: tower.id, caption: 'Made-up caption', credit: 'Made-up name' },
      ],
      parking: [
        {
          name: 'Example Terminal',
          for: ['airline', 'cargo'],
          rows: [
            { who: 'Example Air', where: 'Gates 1 to 4', airlines: ['XXA', 'XXB'] },
            { who: 'Anyone else', where: 'Gate 5' },
          ],
          notes: 'Made-up notes.',
          image: ramp.id,
        },
        { name: 'Example Ramp', for: ['general-aviation'] },
      ],
      scenery: [
        {
          simulators: [sim],
          title: 'Example scenery',
          url: 'https://example.com/scenery',
          type: 'payware',
          by: 'none',
          image: scene.id,
          credit: 'Made-up artist',
        },
      ],
    })
    await makePage(payload, airport, { title: 'Example page', summary: 'Made-up summary.' })

    const { status, body } = await readPilots(payload, 'airports/XX1')

    expect(status).toBe(200)
    expect(body).toEqual({
      faa: 'XX1',
      icao: 'KXXA',
      iata: 'XXA',
      name: 'Example Field',
      city: 'Exampleton',
      state: 'IN',
      latitude: 39.5,
      longitude: -86.25,
      description: 'A made-up airport.',
      image: served(ramp),
      path: '/pilots/xx1',
      history: state([paragraph([text('Opened in a made-up year.')])]),
      images: [
        { image: served(ramp), caption: '', credit: '' },
        { image: served(tower), caption: 'Made-up caption', credit: 'Made-up name' },
      ],
      parking: [
        {
          name: 'Example Terminal',
          for: ['airline', 'cargo'],
          rows: [
            { who: 'Example Air', where: 'Gates 1 to 4', airlines: ['XXA', 'XXB'] },
            { who: 'Anyone else', where: 'Gate 5', airlines: [] },
          ],
          notes: 'Made-up notes.',
          image: served(ramp),
        },
        { name: 'Example Ramp', for: ['general-aviation'], rows: [], notes: '', image: null },
      ],
      scenery: [
        {
          simulators: ['example-sim'],
          title: 'Example scenery',
          url: 'https://example.com/scenery',
          type: 'payware',
          by: null,
          image: served(scene),
          credit: 'Made-up artist',
        },
      ],
      pages: [
        {
          title: 'Example page',
          slug: 'example-page',
          summary: 'Made-up summary.',
          path: '/pilots/xx1/example-page',
        },
      ],
    })
  })

  it('gives an airport with nothing filled in empty text, lists and nulls', async () => {
    await makeAirport(payload, { faa: 'XX1' })

    expect(await one('XX1')).toEqual({
      faa: 'XX1',
      icao: null,
      iata: null,
      name: '',
      city: '',
      state: '',
      latitude: null,
      longitude: null,
      description: '',
      image: null,
      path: '/pilots/xx1',
      history: null,
      images: [],
      parking: [],
      scenery: [],
      pages: [],
    })
  })

  it('gives null for a history whose text was all deleted', async () => {
    await makeAirport(payload, { faa: 'XX1', history: state([paragraph([])]) })
    expect((await one('XX1')).history).toBeNull()
  })

  it('takes the code in any case', async () => {
    await makeAirport(payload, { faa: '9XA' })
    expect((await one('9xa')).faa).toBe('9XA')
  })

  it('answers 404 for an unknown airport and one not shown, by any of its codes', async () => {
    await makeAirport(payload, { faa: 'XX1', icao: 'KXXA', showToPilots: false })
    for (const code of ['XX9', 'XX1', 'KXXA']) {
      const { status, body } = await readPilots(payload, `airports/${code}`)
      expect({ status, body }, code).toEqual(NOT_FOUND)
    }
  })

  it('names who made each scenery: a developer, a published partner, or nobody', async () => {
    const sim = await simulator('example-sim', 1)
    const logo = await upload(payload, svg(), 'Example logo')
    const shop = await partner('Example Shop', published(logo.id))
    const draft = await partner('Example Draft')
    const scenery = (more: Record<string, unknown>) => ({
      simulators: [sim],
      title: 'Example scenery',
      url: 'https://example.com/scenery',
      type: 'freeware',
      ...more,
    })
    await makeAirport(payload, {
      faa: 'XX1',
      scenery: [
        scenery({ by: 'developer', developer: 'Made-up Developer' }),
        scenery({ by: 'partner', partner: shop }),
        scenery({ by: 'partner', partner: draft }),
        scenery({ by: 'none' }),
      ],
    })

    expect((await one('XX1')).scenery.map(({ by }: { by: unknown }) => by)).toEqual([
      { kind: 'developer', name: 'Made-up Developer' },
      {
        kind: 'partner',
        name: 'Example Shop',
        slug: 'example-shop',
        logo: { url: logo.url, alt: 'Example logo', width: 300, height: 300, sizes: {} },
      },
      null,
      null,
    ])
  })

  it('names a scenery’s simulators in the order of their list, a retired one included', async () => {
    const last = await simulator('example-last', 3)
    const retired = await simulator('example-old', 2)
    const first = await simulator('example-first', 1)
    await simulator('example-unused', 0)
    await makeAirport(payload, {
      faa: 'XX1',
      scenery: [
        {
          simulators: [last, retired, first],
          title: 'Example scenery',
          url: 'https://example.com/scenery',
          type: 'freeware',
        },
        {
          simulators: [last],
          title: 'More example scenery',
          url: 'https://example.com/more',
          type: 'freeware',
        },
      ],
    })
    await payload.update({ collection: 'simulators', id: retired, data: { retired: true } })

    expect(
      (await one('XX1')).scenery.map(({ simulators }: { simulators: string[] }) => simulators),
    ).toEqual([['example-first', 'example-old', 'example-last'], ['example-last']])
  })

  it('lists its published pages by order then title, as readers have them', async () => {
    const airport = await makeAirport(payload, { faa: 'XX1' })
    const other = await makeAirport(payload, { faa: 'XX2' })
    await makePage(payload, airport, { title: 'Aardvark', order: 2 })
    await makePage(payload, airport, { title: 'Beta', order: 1 })
    const changed = await makePage(payload, airport, { title: 'Alpha', order: 1 })
    await draftPage(payload, changed.id, { title: 'Zulu', slug: 'zulu', order: 9 })
    await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })
    await makePage(payload, other, { title: 'Elsewhere' })

    expect((await one('XX1')).pages).toEqual([
      { title: 'Alpha', slug: 'alpha', summary: '', path: '/pilots/xx1/alpha' },
      { title: 'Beta', slug: 'beta', summary: '', path: '/pilots/xx1/beta' },
      { title: 'Aardvark', slug: 'aardvark', summary: '', path: '/pilots/xx1/aardvark' },
    ])
  })
})

describe('links and pictures in a rich text', () => {
  const historyOf = async (faa: string) => (await one(faa)).history.root.children

  it('gives a link to a published page its path and title, on any airport', async () => {
    const airport = await makeAirport(payload, { faa: 'XX1' })
    const other = await makeAirport(payload, { faa: 'XX2' })
    const own = await makePage(payload, airport, { title: 'Own page', summary: 'Kept back' })
    await draftPage(payload, own.id, { title: 'Newer title', slug: 'newer' })
    const elsewhere = await makePage(payload, other, { title: 'Other page' })
    await payload.update({
      collection: 'airports',
      id: airport.id,
      data: { history: linksTo({ here: own, there: elsewhere }) },
    })

    const leadsTo = (path: string, title: string) => ({
      linkType: 'internal',
      newTab: false,
      doc: { relationTo: 'airport-pages', value: { path, title } },
    })
    expect(await historyOf('XX1')).toEqual([
      paragraph([
        link('made-up-link', leadsTo('/pilots/xx1/own-page', 'Own page'), 'here'),
        link('made-up-link', leadsTo('/pilots/xx2/other-page', 'Other page'), 'there'),
      ]),
    ])
  })

  it('leaves only the words of a link to a page that isn’t published, or is gone', async () => {
    const airport = await makeAirport(payload, { faa: 'XX1' })
    const draft = await makePage(payload, airport, { title: 'Draft only', _status: 'draft' })
    const gone = await makePage(payload, airport, { title: 'Gone' })
    await payload.update({
      collection: 'airports',
      id: airport.id,
      data: { history: linksTo({ unfinished: draft, deleted: gone }) },
    })
    await payload.delete({ collection: 'airport-pages', id: gone.id })

    const history = await historyOf('XX1')
    expect(history).toEqual([paragraph([text('unfinished'), text('deleted')])])
    expect(JSON.stringify(history)).not.toContain(draft.id)
  })

  it('keeps a link to an address as it was written', async () => {
    const history = state([
      paragraph([
        link(
          'made-up-link',
          { linkType: 'custom', newTab: true, url: 'https://example.com/' },
          'out',
        ),
      ]),
    ])
    await makeAirport(payload, { faa: 'XX1', history })
    expect((await one('XX1')).history).toEqual(history)
  })

  it('fills in a picture in a page’s body, inside a table too', async () => {
    const media = await picture('Example picture')
    const inTable = { ...cell('Made-up cell', 0), children: [uploadNode(media.id)] }
    const airport = await makeAirport(payload, { faa: 'XX1' })
    await makePage(payload, airport, {
      title: 'Example page',
      body: state([
        uploadNode(media.id),
        { type: 'table', version: 1, format: '', indent: 0, children: [row([inTable])] },
      ]),
    })

    const { body } = await readPilots(payload, 'airports/XX1/pages/example-page')
    const [upper, table] = body.body.root.children
    expect(upper.value).toEqual(served(media))
    expect(table.children[0].children[0].children[0].value).toEqual(served(media))
  })
})
