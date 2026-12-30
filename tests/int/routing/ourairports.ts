import { vi } from 'vitest'

/** A made-up OurAirports list, and the replacement for the fetch that would get the real one. */

const HEADER =
  'id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code,local_code'

/** A row of the list; what a test doesn't give is empty. */
export type MadeUpRow = {
  ident: string
  type?: string
  name?: string
  region?: string
  city?: string
  icao?: string
  iata?: string
  gps?: string
  local?: string
}

const quoted = (text: string) => `"${text.replaceAll('"', '""')}"`

export function listOf(rows: MadeUpRow[]): string {
  const lines = rows.map((row, index) =>
    [
      index + 1,
      row.ident,
      row.type ?? 'small_airport',
      quoted(row.name ?? ''),
      0,
      0,
      0,
      'NA',
      (row.region ?? '').slice(0, 2),
      row.region ?? '',
      quoted(row.city ?? ''),
      'no',
      row.icao ?? '',
      row.iata ?? '',
      row.gps ?? '',
      row.local ?? '',
    ].join(','),
  )
  return [HEADER, ...lines].join('\n') + '\n'
}

/** The list the lookup tests find airports in. */
export const MADE_UP_LIST = listOf([
  // A closed airport under KIND's ident comes first and is not to be used.
  { ident: 'KIND', type: 'closed', name: 'Closed Imposter', region: 'US-IN', iata: 'XXX' },
  {
    ident: 'KCMH',
    type: 'large_airport',
    name: 'Made-Up Columbus, International',
    region: 'US-OH',
    icao: 'KCMH',
    iata: 'CMH',
    gps: 'KCMH',
    local: 'CMH',
  },
  // No ICAO code of its own, found through its local code; the made-up list gives it one.
  {
    ident: 'KI69',
    name: 'Made-Up "Clermont" Field',
    region: 'US-OH',
    icao: 'KI69',
    local: 'I69',
  },
  {
    ident: 'KIND',
    type: 'large_airport',
    name: 'Made-Up Indianapolis',
    region: 'US-IN',
    icao: 'KIND',
    iata: 'IND',
    gps: 'KIND',
    local: 'IND',
  },
])

/** Replaces `fetch` with one that answers the list; the mock says how it was called. */
export const stubList = (list: string = MADE_UP_LIST) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(list)),
  )

/** Replaces `fetch` with one that fails as a timeout or a bad answer would. */
export const stubFailure = (how: 'rejects' | 'status') =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (how === 'rejects') throw new DOMException('The operation timed out.', 'TimeoutError')
      return new Response('Not here', { status: 503 })
    }),
  )
