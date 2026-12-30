import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Airport } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { heading, link, list, paragraph, state, text } from '../courseware/lexical'
import { image, invalid, removeUploads, upload } from '../partners/helpers'

/**
 * What an airport's information for pilots may hold (payload decision 0007): the refusals, and what
 * is stored. Who may write it is another file's; these saves skip access.
 */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

afterEach(async () => {
  // An image row needs its picture, so the airports go first.
  await payload.delete({ collection: 'airports', where: { id: { exists: true } } })
  await removeUploads(payload)
})

const create = (data: Record<string, unknown> = {}): Promise<Airport> =>
  payload.create({
    collection: 'airports',
    data: { faa: 'XX1', ...data } as never,
    depth: 0,
  })

const update = (id: string, data: Record<string, unknown>): Promise<Airport> =>
  payload.update({ collection: 'airports', id, data: data as never, depth: 0 })

const picture = async () => (await upload(payload, await image(40, 30))).id

const letters = (length: number) => 'x'.repeat(length)

/** A document of one paragraph, holding one link. */
const prose = (url: string, type: 'link' | 'autolink' = 'link') => {
  const fields = { linkType: 'custom', newTab: false, url }
  return state([paragraph([{ ...link('made-up-link', fields, 'Made-up words'), type }])])
}

const area = (more: Record<string, unknown> = {}) => ({
  name: 'Example Ramp',
  for: ['cargo'],
  ...more,
})

describe('an airport with no information for pilots', () => {
  it('is saved with every field empty and is not shown to pilots', async () => {
    const airport = await create()
    expect(airport.showToPilots).toBe(false)
    expect(airport.facilityKind ?? null).toBeNull()
    expect(airport.publicUse ?? null).toBeNull()
    expect([airport.city, airport.description, airport.history].map((v) => v ?? null)).toEqual([
      null,
      null,
      null,
    ])
    expect(
      [airport.editors, airport.images, airport.parking, airport.scenery].map((v) => v ?? []),
    ).toEqual([[], [], [], []])
  })
})

describe('Show to pilots', () => {
  const NEEDS_FAA = 'An airport needs an FAA identifier to be shown to pilots.'

  it('is refused on an airport with no FAA identifier', async () => {
    expect(await invalid(create({ faa: null, icao: 'KXXA', showToPilots: true }))).toEqual([
      NEEDS_FAA,
    ])
    const airport = await create({ faa: null, icao: 'KXXA' })
    expect(await invalid(update(airport.id, { showToPilots: true }))).toEqual([NEEDS_FAA])
  })

  it('is refused when a shown airport loses its FAA identifier', async () => {
    const airport = await create({ icao: 'KXXA', showToPilots: true })
    expect(airport.showToPilots).toBe(true)
    expect(await invalid(update(airport.id, { faa: '' }))).toEqual([NEEDS_FAA])
  })
})

describe('editors', () => {
  it('are CIDs of digits only', async () => {
    expect(await invalid(create({ editors: ['1000001', '10000O2'] }))).toEqual([
      'A CID is digits only.',
    ])
    expect((await create({ editors: ['1000001', '1000002'] })).editors).toEqual([
      '1000001',
      '1000002',
    ])
  })
})

describe('the description', () => {
  it('is at most 300 characters', async () => {
    expect(await invalid(create({ description: letters(301) }))).toEqual([
      'Keep the description to 300 characters.',
    ])
    expect((await create({ description: letters(300) })).description).toBe(letters(300))
  })
})

describe('the history', () => {
  it.each(['http://example.com', 'mailto:someone@example.com', 'example.com'])(
    'refuses a link to %s',
    async (url) => {
      expect(await invalid(create({ history: prose(url) }))).toEqual(['Links start with https://.'])
    },
  )

  it('holds a link the editor made by itself to the same rule', async () => {
    expect(await invalid(create({ history: prose('http://example.com', 'autolink') }))).toEqual([
      'Links start with https://.',
    ])
  })

  it('keeps prose and an https link', async () => {
    const history = state([
      heading('h2', 'Made-up heading'),
      paragraph([text('Bold and italic', 3)]),
      list('bullet', [[text('One')], [text('Two')]]),
      ...prose('https://example.com/history').root.children,
    ])
    expect((await create({ history })).history).toMatchObject(history)
  })

  const linkedTo = (relationTo: string, value: string) => {
    const fields = { linkType: 'internal', newTab: false, doc: { relationTo, value } }
    return state([paragraph([link('made-up-link', fields, 'Made-up words')])])
  }

  it("links to an airport's page by its record", async () => {
    const { id } = await create()
    const page = await payload.create({
      collection: 'airport-pages',
      data: { airport: id, title: 'Example page' } as never,
      draft: true,
      depth: 0,
    })
    const history = linkedTo('airport-pages', page.id)
    expect((await update(id, { history })).history).toMatchObject(history)
  })

  it('refuses a link to a record that is no page', async () => {
    const { id } = await create()
    // Payload's own message, naming the record.
    expect(await invalid(update(id, { history: linkedTo('airports', id) }))).toEqual([
      expect.stringContaining(
        'This field has the following invalid selections: {"relationTo":"airports"',
      ),
    ])
  })
})

describe('images', () => {
  it('are at most twelve', async () => {
    const id = await picture()
    const images = (count: number) => Array.from({ length: count }, () => ({ image: id }))
    expect(await invalid(create({ images: images(13) }))).toEqual([
      'An airport has at most 12 images.',
    ])
    expect((await create({ images: images(12) })).images).toHaveLength(12)
  })

  it('each have a picture, a caption of up to 200 characters and a credit of up to 100', async () => {
    const id = await picture()
    expect(await invalid(create({ images: [{ caption: 'No picture' }] }))).toEqual([
      'This field is required.',
    ])
    expect(await invalid(create({ images: [{ image: id, caption: letters(201) }] }))).toEqual([
      'This value must be shorter than the max length of 200 characters.',
    ])
    expect(await invalid(create({ images: [{ image: id, credit: letters(101) }] }))).toEqual([
      'This value must be shorter than the max length of 100 characters.',
    ])
    const full = { image: id, caption: letters(200), credit: letters(100) }
    expect((await create({ images: [full] })).images).toMatchObject([full])
  })
})

describe('parking', () => {
  it('is at most ten areas, each with a name and who it is for', async () => {
    expect(await invalid(create({ parking: Array.from({ length: 11 }, () => area()) }))).toEqual([
      'This field requires no more than 10 Rows.',
    ])
    expect(await invalid(create({ parking: [area({ name: '' })] }))).toEqual([
      'This field is required.',
    ])
    expect(await invalid(create({ parking: [area({ for: [] })] }))).toEqual([
      'This field is required.',
    ])
  })

  it('holds up to 60 rows, each with who and where in up to 200 characters', async () => {
    const row = { who: 'Example Air', where: 'Spots 1 to 3' }
    const rows = (...list: unknown[]) => create({ parking: [area({ rows: list })] })
    expect(await invalid(rows(...Array.from({ length: 61 }, () => row)))).toEqual([
      'This field requires no more than 60 Rows.',
    ])
    expect(await invalid(rows({ who: 'Example Air' }))).toEqual(['This field is required.'])
    expect(await invalid(rows({ where: 'Spots 1 to 3' }))).toEqual(['This field is required.'])
    for (const field of ['who', 'where'])
      expect(await invalid(rows({ ...row, [field]: letters(201) }))).toEqual([
        'This value must be shorter than the max length of 200 characters.',
      ])
  })

  it('refuses notes over 500 characters', async () => {
    expect(await invalid(create({ parking: [area({ notes: letters(501) })] }))).toEqual([
      'This value must be shorter than the max length of 500 characters.',
    ])
  })

  it.each(['XX', 'X1X', 'XXXX'])('refuses the airline code %s', async (code) => {
    const rows = [{ who: 'Example Air', where: 'Spots 1 to 3', airlines: ['XXA', code] }]
    expect(await invalid(create({ parking: [area({ rows })] }))).toEqual([
      'Airline codes are three letters, such as AAL.',
    ])
  })

  it('stores an area whole, its airline codes upper-case', async () => {
    const id = await picture()
    const full = area({
      for: ['airline', 'general-aviation', 'business', 'military', 'helicopter', 'other'],
      notes: 'Made-up notes',
      image: id,
    })
    const row = { who: 'Example Air', where: 'Spots 1 to 3' }
    const airport = await create({
      parking: [{ ...full, rows: [{ ...row, airlines: ['xxa', ' xxb '] }] }],
    })
    expect(airport.parking).toMatchObject([
      { ...full, rows: [{ ...row, airlines: ['XXA', 'XXB'] }] },
    ])
  })
})
