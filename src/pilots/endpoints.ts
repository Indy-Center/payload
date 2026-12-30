import type { Endpoint, PayloadRequest, Where } from 'payload'
import { hasBearerToken, unauthorized } from '@/bearer-token'
import { idOf } from '@/courseware/ids'
import { hasText } from '@/has-text'
import { PUBLISHED } from '@/partners/publishing'
import type { Airport, AirportPage, Partner } from '@/payload-types'
import { fillBody } from './body'
import type {
  PilotAirport,
  PilotAirports,
  PilotAirportSummary,
  PilotPage,
  PilotSimulators,
  Scenery,
} from './document'
import { loadImages } from './images'

/**
 * The library's reads for its pilot pages, in the shapes `document.ts` promises (payload decision
 * 0007). The token is the whole check, so every read here goes past access and decides itself what
 * the library gets.
 */

type ImageOf = Awaited<ReturnType<typeof loadImages>>
type SceneryRow = NonNullable<Airport['scenery']>[number]
type ShownAirport = Airport & { faa: string }

/** An airport pilots are shown has an FAA identifier: its path is built from it. */
const isShown = (airport: Airport): airport is ShownAirport => hasText(airport.faa)

const SHOWN: Where = { showToPilots: { equals: true } }

const airportPath = (faa: string) => `/pilots/${faa.toLowerCase()}`

const summaryOf = (airport: ShownAirport, imageOf: ImageOf): PilotAirportSummary => ({
  faa: airport.faa,
  icao: airport.icao || null,
  name: airport.name ?? '',
  city: airport.city ?? '',
  state: airport.state ?? '',
  description: airport.description ?? '',
  image: imageOf(airport.images?.[0]?.image),
  path: airportPath(airport.faa),
})

async function buildAirports(req: PayloadRequest): Promise<PilotAirports> {
  const { docs } = await req.payload.find({
    collection: 'airports',
    where: SHOWN,
    sort: 'faa',
    select: {
      faa: true,
      icao: true,
      name: true,
      city: true,
      state: true,
      description: true,
      images: true,
    },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const airports = (docs as Airport[]).filter(isShown)
  const imageOf = await loadImages(
    req,
    airports.map(({ images }) => images?.[0]?.image),
  )
  return { airports: airports.map((airport) => summaryOf(airport, imageOf)) }
}

/**
 * The shown airport the route's `:faa` names, in any case. The whole record is read: with a
 * `select`, Payload leaves a parking row's airlines and a scenery row's simulators empty.
 */
async function findAirport(req: PayloadRequest): Promise<ShownAirport | null> {
  const { faa } = req.routeParams as { faa: string }
  const { docs } = await req.payload.find({
    collection: 'airports',
    where: { and: [SHOWN, { faa: { equals: faa.toUpperCase() } }] },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs.find(isShown) ?? null
}

const findSimulators = async (req: PayloadRequest) =>
  (
    await req.payload.find({
      collection: 'simulators',
      sort: ['order', 'name'],
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
  ).docs

async function buildSimulators(req: PayloadRequest): Promise<PilotSimulators> {
  return {
    simulators: (await findSimulators(req)).map(({ slug, name, shortName, retired }) => ({
      slug,
      name,
      shortName,
      retired: retired ?? false,
    })),
  }
}

/** The partners these scenery rows name that are published, by id. */
async function findPublishedPartners(
  req: PayloadRequest,
  scenery: SceneryRow[],
): Promise<Map<string, Partner>> {
  const ids = scenery.flatMap(({ partner }) => idOf(partner) ?? [])
  if (ids.length === 0) return new Map()
  const { docs } = await req.payload.find({
    collection: 'partners',
    where: { and: [PUBLISHED, { id: { in: ids } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return new Map(docs.map((partner) => [partner.id, partner]))
}

function madeBy(
  { by, developer, partner }: SceneryRow,
  partners: Map<string, Partner>,
  imageOf: ImageOf,
): Scenery['by'] {
  if (by === 'developer' && hasText(developer)) return { kind: 'developer', name: developer }
  const named = by === 'partner' && partners.get(idOf(partner) ?? '')
  if (!named) return null
  // The slug is never empty: a save fills it from the name.
  return { kind: 'partner', name: named.name, slug: named.slug!, logo: imageOf(named.logo) }
}

/** The airport's published pages, as readers have them, by order then title. */
async function publishedPages(
  req: PayloadRequest,
  airport: ShownAirport,
): Promise<PilotAirport['pages']> {
  const { docs } = await req.payload.find({
    collection: 'airport-pages',
    where: { and: [{ airport: { equals: airport.id } }, { _status: { equals: 'published' } }] },
    sort: ['order', 'title'],
    select: { title: true, slug: true, summary: true, path: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs.map(pageSummary)
}

/** Neither the slug nor the path is ever empty: every save of a page sets both. */
const pageSummary = ({
  title,
  slug,
  summary,
  path,
}: Pick<AirportPage, 'title' | 'slug' | 'summary' | 'path'>) => ({
  title,
  slug: slug!,
  summary: summary ?? '',
  path: path!,
})

async function buildAirport(req: PayloadRequest): Promise<PilotAirport | null> {
  const airport = await findAirport(req)
  if (!airport) return null
  const images = airport.images ?? []
  const parking = airport.parking ?? []
  const scenery = airport.scenery ?? []

  const simulators = await findSimulators(req)
  const partners = await findPublishedPartners(req, scenery)
  const imageOf = await loadImages(req, [
    ...[...images, ...parking, ...scenery].map(({ image }) => image),
    ...[...partners.values()].map(({ logo }) => logo),
  ])

  return {
    ...summaryOf(airport, imageOf),
    iata: airport.iata || null,
    latitude: airport.latitude ?? null,
    longitude: airport.longitude ?? null,
    history: await fillBody(req, airport.history),
    images: images.flatMap((row) => {
      const image = imageOf(row.image)
      return image ? [{ image, caption: row.caption ?? '', credit: row.credit ?? '' }] : []
    }),
    parking: parking.map((area) => ({
      name: area.name,
      for: area.for,
      rows: (area.rows ?? []).map(({ who, where, airlines }) => ({
        who,
        where,
        airlines: airlines ?? [],
      })),
      notes: area.notes ?? '',
      image: imageOf(area.image),
    })),
    scenery: scenery.map((row) => {
      const picked = new Set(row.simulators.map(idOf))
      return {
        simulators: simulators.filter(({ id }) => picked.has(id)).map(({ slug }) => slug),
        title: row.title,
        url: row.url,
        type: row.type,
        by: madeBy(row, partners, imageOf),
        image: imageOf(row.image),
        credit: row.credit ?? '',
      }
    }),
    pages: await publishedPages(req, airport),
  }
}

/**
 * The airport's page at the route's `:slug`: the published one, or in a preview the newest version.
 * A preview finds a page by its newest version's slug or by the one readers have, since a draft may
 * change it.
 */
async function findPage(
  req: PayloadRequest,
  airport: ShownAirport,
  preview: boolean,
): Promise<AirportPage | null> {
  const { slug } = req.routeParams as { slug: string }
  const find = async (draft: boolean, where: Where[]) => {
    const { docs } = await req.payload.find({
      collection: 'airport-pages',
      where: { and: [{ airport: { equals: airport.id } }, ...where] },
      draft,
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
    return docs[0] ?? null
  }
  const readers = () =>
    find(false, [{ slug: { equals: slug } }, { _status: { equals: 'published' } }])
  if (!preview) return readers()

  const newest = await find(true, [{ slug: { equals: slug } }])
  if (newest) return newest
  const published = await readers()
  return published && find(true, [{ id: { equals: published.id } }])
}

async function buildPage(req: PayloadRequest): Promise<PilotPage | null> {
  const airport = await findAirport(req)
  const page = airport && (await findPage(req, airport, req.query?.preview === 'true'))
  if (!page) return null
  const draft = page._status !== 'published'
  return {
    ...pageSummary(page),
    airport: { faa: airport.faa, name: airport.name ?? '', path: airportPath(airport.faa) },
    body: await fillBody(req, page.body),
    // Every save of a published version publishes it, so its last save is when it was published.
    publishedAt: draft ? null : page.updatedAt,
    draft,
  }
}

const HEADERS = { 'Cache-Control': 'private, no-store' }

/** A read for the library's server alone, which nothing may store; 404 when it builds nothing. */
const pilotsRead = <T>(
  path: string,
  build: (req: PayloadRequest) => Promise<T | null>,
): Endpoint => ({
  path: `/pilots/${path}`,
  method: 'get',
  handler: async (req) => {
    if (!hasBearerToken(req, process.env.LIBRARY_API_TOKEN)) return unauthorized()
    const body = await build(req)
    return body === null
      ? Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS })
      : Response.json(body, { headers: HEADERS })
  },
})

export const pilotsEndpoints: Endpoint[] = [
  pilotsRead('airports', buildAirports),
  pilotsRead('airports/:faa', buildAirport),
  pilotsRead('airports/:faa/pages/:slug', buildPage),
  pilotsRead('simulators', buildSimulators),
]
