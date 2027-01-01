import type { PayloadRequest } from 'payload'
import { classGap, criteriaGap, recordGap, type V1Gap } from '@/routing/v1'

/** What a stored route or ADR names, each a row's id or the row itself. */
type Naming = {
  aircraftClasses?: unknown[] | null
  excludedAircraftClasses?: unknown[] | null
  navRequirements?: { criteria: unknown }[] | null
}

const idOf = (related: unknown) =>
  typeof related === 'object' && related !== null ? (related as { id: string }).id : related

/**
 * Whether v1 can carry a stored record, judged by the classes and criteria it names; that a route is
 * silent is for the caller, since v1 has a place for a silent ADR. The classes and criteria are read
 * once here, not populated on each record: a national class has nearly two thousand types.
 */
export async function v1Carries(req: PayloadRequest): Promise<(record: Naming) => boolean> {
  // Past access, for the guarded reads (payload 0006).
  const as = { overrideAccess: true, pagination: false, depth: 0, req } as const
  const { docs: classes } = await req.payload.find({
    collection: 'aircraft-classes',
    select: {
      facility: true,
      types: true,
      carriers: true,
      engineTypes: true,
      performance: true,
      defined: true,
    },
    ...as,
  })
  const { docs: criteria } = await req.payload.find({
    collection: 'nav-criteria',
    select: { facility: true, eramId: true, defined: true },
    ...as,
  })
  const gaps = new Map<unknown, V1Gap | null>([
    ...classes.map((each) => [each.id, classGap(each)] as const),
    ...criteria.map((each) => [each.id, criteriaGap(each)] as const),
  ])
  const gapOf = (related: unknown) => gaps.get(idOf(related)) ?? null

  return ({ aircraftClasses, excludedAircraftClasses, navRequirements }) =>
    recordGap({
      excludesClass: Boolean(excludedAircraftClasses?.length),
      classes: (aircraftClasses ?? []).map(gapOf),
      criteria: (navRequirements ?? []).map(({ criteria }) => gapOf(criteria)),
    }) === null
}
