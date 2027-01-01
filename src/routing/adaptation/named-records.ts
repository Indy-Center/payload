import type { PayloadRequest } from 'payload'
import { ADAPTATION_UPLOAD } from '@/routing/edited-since-upload'
import { classGap, criteriaGap, recordGap, type ClassFilters, type V1Gap } from '@/routing/v1'

/**
 * The aircraft classes and navigation criteria ERAM's records name, each by the facility that owns
 * it and its id. One no uploaded file defines is no reason to refuse the record (ict 0033): it is
 * made with its facility and id alone, marked as not defined, and the report warns.
 */

/** A class or criteria as a record names it. A class's `id` is its code. */
export type Named = { facility: string; id: string }

/** What a record of ADAR.xml or ADR.xml names. A criteria's `id` is as the file writes it. */
export type NamingRecord = {
  /** The classes the record includes (`NATALL`, which names none, left out), each once. */
  aircraftClasses: Named[]
  excludedAircraftClasses: Named[]
  navRequirements: { criteria: Named; priority: number | null }[]
}

/** One the CMS holds; in a check, one the upload would make has an id of no row. */
export type Held = {
  id: string
  defined: boolean
  /** Why the v1 reads leave out a record that names it, or null where they don't. */
  gap: V1Gap | null
}

export const heldClass = (id: string, filters: ClassFilters): Held => ({
  id,
  defined: filters.defined === true,
  gap: classGap(filters),
})
export const heldCriterion = (
  id: string,
  criteria: { facility: string; eramId: string; defined?: boolean | null },
): Held => ({ id, defined: criteria.defined === true, gap: criteriaGap(criteria) })

export type HeldRecords = {
  /** By `owned`. */
  byName: Map<string, Held>
  /** By code: classes from before they had a facility, which no ACCriteria.xml has placed yet. */
  unowned: Map<string, Held>
}

/** What the CMS holds, once the upload's `ACCriteria.xml` and `IERRCriteria.xml` are in it. */
export type HeldByCms = { classes: HeldRecords; criteria: HeldRecords }

/** A class or criteria as a report names it: a code or id is unique only within its facility. */
export const owned = (facility: string, id: string) => `${facility} ${id}`

/** The id a check gives a record the upload would make. */
export const notYetStored = (name: string) => `new:${name}`

export const undefinedClassNote = (record: string, name: string) =>
  `Record ${record} names class ${name}, which no uploaded ACCriteria.xml defines.`
export const undefinedCriteriaNote = (record: string, name: string) =>
  `Record ${record} names criteria ${name}, which no uploaded IERRCriteria.xml defines.`

export async function heldClasses(req: PayloadRequest): Promise<HeldRecords> {
  const { docs } = await req.payload.find({
    collection: 'aircraft-classes',
    pagination: false,
    depth: 0,
    select: {
      facility: true,
      code: true,
      types: true,
      carriers: true,
      engineTypes: true,
      performance: true,
      defined: true,
    },
    req,
    overrideAccess: true,
  })
  const held: HeldRecords = { byName: new Map(), unowned: new Map() }
  for (const doc of docs) {
    const each = heldClass(doc.id, doc)
    if (doc.facility) held.byName.set(owned(doc.facility, doc.code), each)
    else held.unowned.set(doc.code, each)
  }
  return held
}

export async function heldCriteria(req: PayloadRequest): Promise<HeldRecords> {
  const { docs } = await req.payload.find({
    collection: 'nav-criteria',
    pagination: false,
    depth: 0,
    select: { facility: true, eramId: true, defined: true },
    req,
    overrideAccess: true,
  })
  return {
    byName: new Map(
      docs.map((doc) => [owned(doc.facility, doc.eramId), heldCriterion(doc.id, doc)]),
    ),
    unowned: new Map(),
  }
}

/** The one a record names, by facility and id, else a class of that code with no facility yet. */
export const heldAs = (held: HeldRecords, { facility, id }: Named): Held | undefined =>
  held.byName.get(owned(facility, id)) ?? held.unowned.get(id)

/**
 * Adds to `held` each one named that isn't there, making it in the CMS unless this is a check. Made
 * below access: the upload makes them whoever may edit classes and criteria.
 */
async function addPlaceholders(
  req: PayloadRequest,
  collection: 'aircraft-classes' | 'nav-criteria',
  named: readonly Named[],
  held: HeldRecords,
  dryRun: boolean,
): Promise<void> {
  const as = {
    req,
    user: req.user,
    overrideAccess: true,
    depth: 0,
    context: { [ADAPTATION_UPLOAD]: true },
  } as const
  for (const each of named) {
    if (heldAs(held, each)) continue
    const { facility, id } = each
    const name = owned(facility, id)
    let made = notYetStored(name)
    if (!dryRun) {
      const { id: row } =
        collection === 'aircraft-classes'
          ? await req.payload.create({
              collection,
              data: { facility, code: id, label: '', defined: false },
              ...as,
            })
          : await req.payload.create({
              collection,
              data: { facility, eramId: id, defined: false },
              ...as,
            })
      made = row
    }
    held.byName.set(
      name,
      collection === 'aircraft-classes'
        ? heldClass(made, { defined: false })
        : heldCriterion(made, { facility, eramId: id, defined: false }),
    )
  }
}

const classesOf = (record: NamingRecord) => [
  ...record.aircraftClasses,
  ...record.excludedAircraftClasses,
]
const criteriaOf = (record: NamingRecord) => record.navRequirements.map(({ criteria }) => criteria)

/** Adds to `held` a placeholder for each class and criteria the records name that isn't there. */
export async function holdAllNamed(
  req: PayloadRequest,
  records: readonly NamingRecord[],
  held: HeldByCms,
  dryRun: boolean,
): Promise<void> {
  await addPlaceholders(req, 'aircraft-classes', records.flatMap(classesOf), held.classes, dryRun)
  await addPlaceholders(req, 'nav-criteria', records.flatMap(criteriaOf), held.criteria, dryRun)
}

/** What a record names as its collection stores it, by row. `holdAllNamed` comes first. */
export function namedValues(record: NamingRecord, held: HeldByCms) {
  const classIds = (named: readonly Named[]) => named.map((each) => heldAs(held.classes, each)!.id)
  return {
    aircraftClasses: classIds(record.aircraftClasses),
    excludedAircraftClasses: classIds(record.excludedAircraftClasses),
    navRequirements: record.navRequirements.map(({ criteria, priority }) => ({
      criteria: heldAs(held.criteria, criteria)!.id,
      priority,
    })),
  }
}

/** Why the v1 reads leave out a record, or null where they serve it. `holdAllNamed` comes first. */
export const gapOfRecord = (record: NamingRecord, held: HeldByCms, silent = false): V1Gap | null =>
  recordGap({
    silent,
    excludesClass: record.excludedAircraftClasses.length > 0,
    classes: record.aircraftClasses.map((each) => heldAs(held.classes, each)!.gap),
    criteria: criteriaOf(record).map((each) => heldAs(held.criteria, each)!.gap),
  })

/** A line for each class and criteria a record names that no file defines. */
export function undefinedNotes(
  recordId: string,
  record: NamingRecord,
  { classes, criteria }: HeldByCms,
  /** The classes its crossing lines name, which have no placeholder. */
  lineClasses: readonly Named[] = [],
): string[] {
  const names = (named: readonly Named[], held: HeldRecords) => [
    ...new Set(
      named
        .filter((each) => !heldAs(held, each)?.defined)
        .map(({ facility, id }) => owned(facility, id)),
    ),
  ]
  return [
    ...names([...classesOf(record), ...lineClasses], classes).map((name) =>
      undefinedClassNote(recordId, name),
    ),
    ...names(criteriaOf(record), criteria).map((name) => undefinedCriteriaNote(recordId, name)),
  ]
}
