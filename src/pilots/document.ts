import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'

/**
 * What the CMS serves to the library for its pilot pages: the contract (payload decision 0007).
 *
 * Each read is a GET that takes the library's server credential, `LIBRARY_API_TOKEN`, as a bearer
 * token; anyone else, the other apps included, gets 401. No answer may be stored
 * (`Cache-Control: private, no-store`).
 *
 * - `GET /api/pilots/airports` is `PilotAirports`: every airport shown to pilots, which is one with
 *   "Show to pilots" on and an FAA identifier.
 * - `GET /api/pilots/airports/:faa` is `PilotAirport`, by FAA identifier in any case; a 404 when the
 *   airport is unknown or not shown.
 * - `GET /api/pilots/airports/:faa/pages/:slug` is `PilotPage`: the published page of a shown
 *   airport, or a 404. With `?preview=true` it is the newest draft where there is one newer than
 *   the published page, and a page never published is served too.
 * - `GET /api/pilots/simulators` is `PilotSimulators`.
 *
 * **The library decides who may ask for a preview.** The CMS serves one to the token without asking
 * who it is for, so the library must not send a draft to someone who may not preview.
 *
 * What routing keeps on an airport for ICT (its owning center, and airports pilots aren't shown) is
 * not here: ICT reads that at `/api/routing/v1/airports`, `src/routing/documents.ts`.
 */

/**
 * A `media` record's picture: its address, its alt text, and the resized copies it has. The width
 * and height are null for a file that isn't an image.
 */
export type Image = {
  url: string
  alt: string
  width: number | null
  height: number | null
  /** By size name, such as `thumbnail`. A copy larger than the original isn't made. */
  sizes: Record<string, { url: string; width: number; height: number }>
}

export type PilotAirports = {
  /** By FAA identifier, A to Z. */
  airports: PilotAirportSummary[]
}

export type PilotAirportSummary = {
  faa: string
  icao: string | null
  /** Empty when unset, as are the city, state and description. */
  name: string
  city: string
  state: string
  description: string
  /** The first of the airport's images, or null. */
  image: Image | null
  /** `/pilots/<faa, lower-case>`. */
  path: string
}

export type PilotAirport = PilotAirportSummary & {
  iata: string | null
  /** Decimal degrees, north and east positive. */
  latitude: number | null
  longitude: number | null
  /** As a page's `body`; null when empty. */
  history: SerializedEditorState | null
  /** In the editor's order. */
  images: { image: Image; caption: string; credit: string }[]
  parking: ParkingArea[]
  scenery: Scenery[]
  /** Its published pages, by order then title. */
  pages: { title: string; slug: string; summary: string; path: string }[]
}

export type ParkingArea = {
  name: string
  for: (
    'airline' | 'cargo' | 'general-aviation' | 'business' | 'military' | 'helicopter' | 'other'
  )[]
  /** Who parks where, in words. `airlines` are three-letter ICAO codes. */
  rows: { who: string; where: string; airlines: string[] }[]
  notes: string
  image: Image | null
}

export type Scenery = {
  /** Slugs of `PilotSimulators`, in that list's order; a retired one is still named. */
  simulators: string[]
  title: string
  /** Always `https`. */
  url: string
  type: 'freeware' | 'payware'
  /**
   * Who made it: a developer by name, or a published partner. Null when nobody is named or the
   * partner isn't published.
   */
  by:
    | { kind: 'developer'; name: string }
    | { kind: 'partner'; name: string; slug: string; logo: Image | null }
    | null
  image: Image | null
  credit: string
}

export type PilotPage = {
  title: string
  slug: string
  summary: string
  path: string
  airport: { faa: string; name: string; path: string }
  /**
   * Lexical's JSON, drawn by `@indy-center/svelte`'s `RichText`; null when empty. It is filled in
   * with only what a page draws:
   *
   * - an upload's `value` is an `Image`; one whose file was deleted is left out;
   * - a link to a page, an airport's or a book's, has `fields.doc.value` as a `LinkedPage`. When
   *   that page isn't published there is no link: its words stand in its place, as plain text. A
   *   book's page is published while its book's newest revision has it and the book isn't
   *   withdrawn;
   * - a link to an address has an `https` `fields.url` and no `doc`; one with another address, or
   *   none, is its words too.
   */
  body: SerializedEditorState | null
  /** When this version was published; null for a draft. */
  publishedAt: string | null
  /** True when this is a draft that isn't what readers get. */
  draft: boolean
}

/** What a link in a rich text carries of the page it leads to, as readers have that page. */
export type LinkedPage = { path: string; title: string }

export type PilotSimulators = {
  /** By order then name, retired ones included. */
  simulators: { slug: string; name: string; shortName: string; retired: boolean }[]
}
