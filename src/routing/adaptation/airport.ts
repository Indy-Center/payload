import type { Release } from './form'
import { readRecords, textOf, type XmlSource } from './xml'

/**
 * `Airport.xml`, read for airports (routing decisions 0003 and 0004). The real file holds about
 * 21,000 `AirportData` records, so it is read as a stream and each record is cut down to the few
 * values an airport keeps.
 */

export type AirportRecord = {
  /** `AirportId`, upper-case. */
  id: string
  /** Whether the id is an ICAO identifier (`IsIcaoAirport`), else it is an FAA one. */
  isIcao: boolean
  /** The owning centre, if the record names one. */
  artcc: string | null
  /** Decimal degrees; null where the file's value can't be read. */
  latitude: number | null
  longitude: number | null
}

export type AirportFile = {
  release: Release
  /** One record for each distinct id (the last of a repeated id wins). */
  airports: AirportRecord[]
}

// Degrees, minutes, seconds and hundredths of a second, then a hemisphere letter:
// `39594901N` is 39 59 49.01 N and `082533177W` is 82 53 31.77 W.
const LATITUDE = /^(\d{2})(\d{2})(\d{2})(\d{2})([NS])$/
const LONGITUDE = /^(\d{3})(\d{2})(\d{2})(\d{2})([EW])$/

/** Decimal degrees to six places, south and west negative; null for text that isn't a coordinate. */
export function parseCoordinate(text: string | null, axis: 'latitude' | 'longitude') {
  const match = text?.match(axis === 'latitude' ? LATITUDE : LONGITUDE)
  if (!match) return null
  const [degrees, minutes, seconds, hundredths] = match.slice(1, 5).map(Number)
  const value = degrees + minutes / 60 + (seconds + hundredths / 100) / 3600
  const signed = match[5] === 'S' || match[5] === 'W' ? -value : value
  return Math.round(signed * 1e6) / 1e6
}

export async function readAirports(source: XmlSource): Promise<AirportFile> {
  const airports = new Map<string, AirportRecord>()

  const release = await readRecords(
    source,
    { root: 'Airport_Records', kind: 'an Airport file' },
    (record) => {
      if (record.name !== 'AirportData') return
      const id = textOf(record, 'AirportId')?.toUpperCase()
      if (!id) return
      airports.set(id, {
        id,
        isIcao: textOf(record, 'IsIcaoAirport')?.toLowerCase() === 'true',
        artcc: textOf(record, 'ArtccId')?.toUpperCase() ?? null,
        latitude: parseCoordinate(textOf(record, 'Latitude'), 'latitude'),
        longitude: parseCoordinate(textOf(record, 'Longitude'), 'longitude'),
      })
    },
  )

  return { release, airports: [...airports.values()] }
}
