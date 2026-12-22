import type { PayloadRequest } from 'payload'

/**
 * An aircraft class as `GET /api/public/v1/aircraft-classes` serves it (routing decision 0008). A
 * contract with apps we don't deploy: it is written here, not taken from `payload-types`.
 */
export type PublicAircraftClass = {
  /** What a route's `aircraftClasses` names. */
  code: string
  /** A name for people; an empty string when none is written. */
  label: string
  /** The ICAO aircraft types in the class. */
  types: string[]
}

/** Every class. */
export async function aircraftClassesDocument(req: PayloadRequest): Promise<PublicAircraftClass[]> {
  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    pagination: false,
    sort: 'code',
    depth: 0,
    req,
  })
  return docs.map((aircraftClass) => ({
    code: aircraftClass.code,
    label: aircraftClass.label ?? '',
    types: aircraftClass.types ?? [],
  }))
}
