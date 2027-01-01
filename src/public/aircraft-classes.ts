import type { PayloadRequest } from 'payload'
import { classGap, ofV1Center, v1Filters } from '@/routing/v1'
import { notEnded } from './routes'
import { v1Carries } from './v1-gaps'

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
 * The national classes, and any a route or ADR v1 serves names, whichever facility's it is; one that
 * only a crossing line names is not served. The CMS holds every facility's, which this read never
 * carried. Nor is one this shape can't carry (`src/routing/v1.ts`).
 */
export async function aircraftClassesDocument(req: PayloadRequest): Promise<PublicAircraftClass[]> {
  // Past access, for the guarded read (payload 0006).
  const as = { overrideAccess: true, pagination: false, depth: 0, req } as const
  const names = {
    aircraftClasses: true,
    excludedAircraftClasses: true,
    navRequirements: true,
  } as const
  const { docs: routes } = await req.payload.find({
    collection: 'adars',
    where: { and: [ofV1Center(), notEnded(new Date())] },
    select: { ...names, routeString: true },
    ...as,
  })
  const { docs: adrs } = await req.payload.find({
    collection: 'adrs',
    where: ofV1Center(),
    select: names,
    ...as,
  })
  const carried = await v1Carries(req)
  const named = [
    ...routes.filter((route) => route.routeString && carried(route)),
    ...adrs.filter((adr) => carried(adr)),
  ].flatMap((record) => (record.aircraftClasses ?? []) as string[])

  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    where: { or: [{ facility: { equals: 'NAT' } }, { id: { in: [...new Set(named)] } }] },
    sort: 'code',
    ...as,
  })
  return docs
    .filter((aircraftClass) => classGap(aircraftClass) === null)
    .map((aircraftClass) => ({
      code: aircraftClass.code,
      label: aircraftClass.label ?? '',
      ...v1Filters(aircraftClass),
    }))
}
