/**
 * An airport's code is its ICAO identifier or, when it has none, its FAA one (routing decision
 * 0003). Everything that shows or serves an airport's code goes through here.
 */
export type AirportIdentifiers = { icao?: string | null; faa?: string | null }

export const airportCode = (airport: AirportIdentifiers): string =>
  airport.icao || airport.faa || ''

/** Airports under each identifier they have; of two sharing one, the later in the list wins. */
export const airportsByIdentifier = <T extends AirportIdentifiers>(
  airports: readonly T[],
): Map<string, T> => {
  const found = new Map<string, T>()
  for (const airport of airports) {
    if (airport.faa) found.set(airport.faa, airport)
    if (airport.icao) found.set(airport.icao, airport)
  }
  return found
}
