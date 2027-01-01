import type { PayloadRequest } from 'payload'
import { notEnded } from '@/public/routes'

/**
 * What `GET /api/routing/v2/aircraft-classes` serves: the classes the v2 `adars` and `adrs` name, in
 * the files' terms. A contract with ICT, written here and not taken from `payload-types`.
 */
export type AircraftClassesV2 = { classes: AircraftClassV2[] }

/** A class, known by its facility and id together. A filter it doesn't have is null. */
export type AircraftClassV2 = {
  /**
   * `NAT`, or the center that owns the class. Null on one stored before the CMS kept it, until the
   * next upload of an `ACCriteria.xml` that has the class.
   */
  facility: string | null
  id: string
  /** The CMS's own name for people; empty where none is written. */
  label: string
  /** False for one a record names that no uploaded file defines: its four filters are then null. */
  defined: boolean
  /** ICAO aircraft types. */
  aircraftTypes: string[] | null
  /** Airline designators. */
  carrierIds: string[] | null
  engineTypes: ('P' | 'T' | 'J')[] | null
  /** As the file writes it; only a class made by hand can lack either of the first two. */
  performance: {
    climbDescentIndicator: 'CLIMB' | 'DESCENT' | null
    /** Hundreds of feet. */
    referenceAltitude: number | null
    /** Feet per minute. */
    minAltitudeRate: number | null
    maxAltitudeRate: number | null
    /** Knots, true. */
    minSpeedTas: number | null
    maxSpeedTas: number | null
  } | null
}

const keyOf = (facility: string | null | undefined, id: string) => `${facility || ''} ${id}`

const filled = <T>(list: T[] | null | undefined): T[] | null => (list?.length ? list : null)

/**
 * Every class a served route, ADR or crossing line names, included or excluded, and every national
 * one. A line keeps its classes as text, so one that only lines name may have no row: it is served
 * as not defined, as the upload stores one that a record names.
 */
export async function aircraftClassesV2(req: PayloadRequest): Promise<AircraftClassesV2> {
  // Past access, for the guarded reads (payload 0006).
  const as = { overrideAccess: true, pagination: false, depth: 0, req } as const
  const { docs: routes } = await req.payload.find({
    collection: 'adars',
    where: notEnded(new Date()),
    select: { aircraftClasses: true, excludedAircraftClasses: true },
    ...as,
  })
  const { docs: adrs } = await req.payload.find({
    collection: 'adrs',
    select: { aircraftClasses: true, excludedAircraftClasses: true, crossingLines: true },
    ...as,
  })
  const named = new Set(
    [...routes, ...adrs].flatMap(
      ({ aircraftClasses, excludedAircraftClasses }) =>
        [...(aircraftClasses ?? []), ...(excludedAircraftClasses ?? [])] as string[],
    ),
  )
  const onLines = new Map(
    adrs
      .flatMap(({ crossingLines }) => crossingLines ?? [])
      .flatMap(({ classCriteria }) => classCriteria ?? [])
      .map(({ facility, code }) => [keyOf(facility, code), { facility: facility || null, code }]),
  )

  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    where: {
      or: [
        { facility: { equals: 'NAT' } },
        { id: { in: [...named] } },
        // Any facility's of that code, narrowed below to the line's.
        { code: { in: [...onLines.values()].map(({ code }) => code) } },
      ],
    },
    ...as,
  })
  const classes = docs
    .filter(
      ({ id, facility, code }) =>
        facility === 'NAT' || named.has(id) || onLines.has(keyOf(facility, code)),
    )
    .map((stored): AircraftClassV2 => {
      const { types, carriers, engineTypes, performance } = stored.defined ? stored : {}
      const limits = {
        climbDescentIndicator: performance?.climbDescentIndicator ?? null,
        referenceAltitude: performance?.referenceAltitude ?? null,
        minAltitudeRate: performance?.minAltitudeRate ?? null,
        maxAltitudeRate: performance?.maxAltitudeRate ?? null,
        minSpeedTas: performance?.minSpeedTas ?? null,
        maxSpeedTas: performance?.maxSpeedTas ?? null,
      }
      return {
        facility: stored.facility || null,
        id: stored.code,
        label: stored.label ?? '',
        defined: stored.defined ?? false,
        aircraftTypes: filled(types),
        carrierIds: filled(carriers),
        engineTypes: filled(engineTypes),
        performance: Object.values(limits).some((limit) => limit !== null) ? limits : null,
      }
    })

  const served = new Set(classes.map(({ facility, id }) => keyOf(facility, id)))
  for (const [key, { facility, code }] of onLines) {
    if (served.has(key)) continue
    classes.push({
      facility,
      id: code,
      label: '',
      defined: false,
      aircraftTypes: null,
      carrierIds: null,
      engineTypes: null,
      performance: null,
    })
  }
  const sortKey = ({ facility, id }: AircraftClassV2) => `${id} ${facility ?? ''}`
  return { classes: classes.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1)) }
}
