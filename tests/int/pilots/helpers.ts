import type { Payload } from 'payload'
import type { Airport, AirportPage } from '@/payload-types'
import { endpointResponse, resetDatabase } from '../courseware/helpers'
import { link, paragraph, state } from '../courseware/lexical'
import { removeUploads } from '../partners/helpers'

/** Empties the database and the media folder. */
export async function clear(payload: Payload) {
  // A picture among an airport's images can't be deleted, so the airports go first.
  const all = { id: { exists: true } }
  await payload.delete({ collection: 'airport-pages', where: all })
  await payload.delete({ collection: 'airports', where: all })
  await removeUploads(payload)
  await resetDatabase(payload)
}

/** GETs a pilots read as the library reaches it: with its token, unless another (or none) is given. */
export async function readPilots(payload: Payload, path: string, token?: string | null) {
  const response = await endpointResponse(payload, `/pilots/${path}`, { token })
  return { status: response.status, headers: response.headers, body: await response.json() }
}

export const NOT_FOUND = { status: 404, body: { error: 'Not found' } }

/** An airport shown to pilots, unless told otherwise. */
export const makeAirport = (payload: Payload, data: Record<string, unknown>): Promise<Airport> =>
  payload.create({
    collection: 'airports',
    data: { showToPilots: true, ...data } as never,
    depth: 0,
  })

/** An airport's page, published unless told otherwise. */
export const makePage = (
  payload: Payload,
  airport: Airport,
  data: Record<string, unknown>,
): Promise<AirportPage> =>
  payload.create({
    collection: 'airport-pages',
    data: { airport: airport.id, _status: 'published', ...data } as never,
    depth: 0,
  })

/** A newer draft of a page. */
export const draftPage = (payload: Payload, id: string, data: Partial<AirportPage>) =>
  payload.update({ collection: 'airport-pages', id, data, draft: true, depth: 0 })

/** A document holding a link to each of these airport pages, with the words given. */
export const linksTo = (pages: Record<string, AirportPage>) =>
  state([
    paragraph(
      Object.entries(pages).map(([words, { id }]) =>
        link(
          'made-up-link',
          {
            linkType: 'internal',
            newTab: false,
            doc: { relationTo: 'airport-pages', value: id },
          },
          words,
        ),
      ),
    ),
  ])

/** An upload in a body, as the editor saves it. */
export const uploadNode = (media: string) => ({
  type: 'upload',
  version: 3,
  format: '',
  id: 'made-up-upload',
  relationTo: 'media',
  value: media,
  fields: null,
})
