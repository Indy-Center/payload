import type { PayloadRequest } from 'payload'
import { notEnded } from './routes'

/**
 * An aircraft class as `GET /api/routing/v1/aircraft-classes` serves it (routing decision 0008). A
 * contract with ICT: it is written here, not taken from `payload-types`.
 */
export type PublicAircraftClass = {
  /** What a route's `aircraftClasses` names. */
  code: string
  /** A name for people; an empty string when none is written. */
  label: string
  /** The ICAO aircraft types in the class. */
  types: string[]
  /**
   * The carriers in the class, airline designators (routing decision 0009). A flight fits the class
   * if its type is in `types` or its airline is in `carriers`.
   */
  carriers: string[]
}

/**
 * The national classes, and any a served route or an ADR names; one that only a crossing line names
 * is not served. The CMS holds every facility's, which this read never carried. Nor is one this
 * shape can't carry: a class nobody has defined, or one with an engine or performance filter.
 */
export async function aircraftClassesDocument(req: PayloadRequest): Promise<PublicAircraftClass[]> {
  // Past access, for the guarded read (payload 0006).
  const as = { overrideAccess: true, pagination: false, depth: 0, req } as const
  const { docs: routes } = await req.payload.find({
    collection: 'adars',
    where: notEnded(new Date()),
    select: { aircraftClasses: true },
    ...as,
  })
  const { docs: adrs } = await req.payload.find({
    collection: 'adrs',
    select: { aircraftClasses: true },
    ...as,
  })
  const named = [...routes, ...adrs].flatMap((record) => (record.aircraftClasses ?? []) as string[])

  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    where: {
      and: [
        { defined: { equals: true } },
        { or: [{ facility: { equals: 'NAT' } }, { id: { in: [...new Set(named)] } }] },
      ],
    },
    sort: 'code',
    ...as,
  })
  return docs
    .filter(
      ({ engineTypes, performance }) =>
        !engineTypes?.length && Object.values(performance ?? {}).every((value) => value == null),
    )
    .map((aircraftClass) => ({
      code: aircraftClass.code,
      label: aircraftClass.label ?? '',
      types: aircraftClass.types ?? [],
      carriers: aircraftClass.carriers ?? [],
    }))
}
