/**
 * "Near ZID" (ict 0024): inside Indy Center's boundary, or within a margin of it. A fix is marked
 * with it; nothing is left out by it (ict 0027). The boundary is NASR's, as rings of points; ERAM's
 * own area of interest is not published.
 */

/**
 * How far past ZID's boundary the area reaches, in nautical miles: the reach of ERAM's area of
 * interest, measured from the `Fix.xml` of March 2026 (ict 0024).
 */
export const AREA_MARGIN_NMI = 60

/** Decimal degrees, north and east positive. */
export type Position = { latitude: number; longitude: number }

/** A position as a file gives it: either part is null where its value can't be read. */
export type ReadPosition = { latitude: number | null; longitude: number | null }

export const isPosition = (position: ReadPosition): position is Position =>
  position.latitude !== null && position.longitude !== null

/** A boundary: each ring's points in order, closed back to its first. */
export type Rings = readonly (readonly Position[])[]

const EARTH_RADIUS_NMI = 3440.065
const radians = (degrees: number) => (degrees * Math.PI) / 180

/** The great-circle distance between two positions. */
function distanceNmi(a: Position, b: Position): number {
  const dLat = radians(b.latitude - a.latitude)
  const dLon = radians(b.longitude - a.longitude)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_NMI * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Each of a ring's segments, the one closing it included. */
const segmentsOf = (ring: readonly Position[]) =>
  ring.map((from, index) => [from, ring[(index + 1) % ring.length]] as const)

/** Whether a ray east from the point crosses the ring an odd number of times. */
function insideRing(point: Position, ring: readonly Position[]): boolean {
  let inside = false
  for (const [a, b] of segmentsOf(ring)) {
    if (a.latitude > point.latitude === b.latitude > point.latitude) continue
    const crossing =
      a.longitude +
      ((point.latitude - a.latitude) / (b.latitude - a.latitude)) * (b.longitude - a.longitude)
    if (point.longitude < crossing) inside = !inside
  }
  return inside
}

/**
 * The distance from a point to a segment taken as straight between its ends, which is close enough
 * over a center's boundary: the nearest point is found on a flat map around the point, and the
 * distance to it is great-circle.
 */
function distanceToSegmentNmi(point: Position, a: Position, b: Position): number {
  const shrink = Math.cos(radians(point.latitude))
  const ax = (a.longitude - point.longitude) * shrink
  const ay = a.latitude - point.latitude
  const dx = (b.longitude - a.longitude) * shrink
  const dy = b.latitude - a.latitude
  const length = dx * dx + dy * dy
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length))
  return distanceNmi(point, {
    latitude: a.latitude + along * (b.latitude - a.latitude),
    longitude: a.longitude + along * (b.longitude - a.longitude),
  })
}

/** Whether a point is inside any ring, or within `AREA_MARGIN_NMI` of any segment of one. */
export function inArea(point: Position, rings: Rings): boolean {
  if (rings.some((ring) => insideRing(point, ring))) return true
  return rings.some((ring) =>
    segmentsOf(ring).some(([a, b]) => distanceToSegmentNmi(point, a, b) <= AREA_MARGIN_NMI),
  )
}
