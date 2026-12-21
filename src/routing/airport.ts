/**
 * An airport's code is its ICAO identifier or, when it has none, its FAA one (routing decision
 * 0003). Everything that shows or serves an airport's code goes through here.
 */
export type AirportIdentifiers = { icao?: string | null; faa?: string | null }

export const airportCode = (airport: AirportIdentifiers): string =>
  airport.icao || airport.faa || ''
