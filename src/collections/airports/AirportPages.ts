import type {
  CollectionConfig,
  FieldHook,
  PayloadRequest,
  RelationshipFieldSingleValidation,
} from 'payload'
import { relationship } from 'payload/shared'
import {
  airportPageAccess,
  duplicateSaysAirport,
  hiddenFromLinkers,
  listPublishedToLinkers,
  namedEditorsSaveDrafts,
  putBackOwnDrafts,
} from '@/airports/access'
import { airportPagePath } from '@/airports/pages'
import { idOf } from '@/courseware/ids'
import { hasText } from '@/has-text'
import { pageDefinition, pageOrderField } from '@/page-collections/definition'
import type { AirportPage } from '@/payload-types'

const NO_FAA = "That airport has no FAA identifier, so it can't have pages."
const STAYS = 'A page stays with its airport. Make a new page on the other airport.'

/** The airport's FAA identifier, read past access: a page's editor may not read every airport. */
async function faaOf(req: PayloadRequest, id: string): Promise<string | null> {
  const airport = await req.payload.findByID({
    collection: 'airports',
    id,
    depth: 0,
    select: { faa: true },
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  return hasText(airport?.faa) ? airport.faa : null
}

const airport: RelationshipFieldSingleValidation = async (value, options) => {
  const valid = await relationship(value, options)
  if (valid !== true) return valid
  const id = idOf(value as AirportPage['airport'])
  const before = idOf(options.previousValue as AirportPage['airport'] | undefined)
  if (options.operation === 'update' && before && before !== id) return STAYS
  return id && (await faaOf(options.req, id)) ? true : NO_FAA
}

/** Whatever was sent, the path is the airport's and the slug's. */
const setPath: FieldHook<AirportPage> = async ({ data, originalDoc, req }) => {
  const id = idOf(data?.airport ?? originalDoc?.airport)
  const slug = data?.slug ?? originalDoc?.slug
  const faa = id && (await faaOf(req, id))
  // Without either the save is refused.
  return faa && slug ? airportPagePath(faa, slug) : (originalDoc?.path ?? null)
}

const page = pageDefinition({
  drafts: true,
  slug: {
    among: (saved) => {
      const id = idOf(saved.airport as AirportPage['airport'])
      return id ? { airport: { equals: id } } : null
    },
    taken: 'This airport already has a page with that slug.',
  },
})

/**
 * An airport's pages for pilots (payload decision 0007), such as a procedure flown at that airport
 * alone. Each belongs to one airport for good.
 */
export const AirportPages: CollectionConfig = {
  slug: 'airport-pages',
  labels: { singular: 'Airport page', plural: 'Airport pages' },
  ...page.settings,
  admin: {
    ...page.settings.admin,
    defaultColumns: ['title', 'airport', '_status', 'updatedAt'],
    group: 'Airports',
    hidden: hiddenFromLinkers,
  },
  access: airportPageAccess,
  hooks: {
    ...page.settings.hooks,
    beforeOperation: [
      duplicateSaysAirport,
      namedEditorsSaveDrafts,
      listPublishedToLinkers,
      ...(page.settings.hooks?.beforeOperation ?? []),
    ],
    afterOperation: [putBackOwnDrafts, ...(page.settings.hooks?.afterOperation ?? [])],
  },
  fields: [
    {
      name: 'airport',
      type: 'relationship',
      relationTo: 'airports',
      required: true,
      index: true,
      validate: airport,
      admin: { description: 'It can’t change once saved.' },
    },
    ...page.fields,
    pageOrderField('Where the page sits in its airport’s list, lower first, then by title.'),
    {
      name: 'path',
      type: 'text',
      hooks: { beforeChange: [setPath] },
      admin: {
        readOnly: true,
        description: 'Where the library shows the page, from its airport and slug.',
      },
    },
  ],
}
