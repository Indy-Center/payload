import type { PayloadRequest } from 'payload'
import { ADAPTATION_UPLOAD } from '@/routing/edited-since-upload'

/**
 * The aircraft classes and navigation criteria ERAM's records name, each by the facility that owns
 * it and its id. One no uploaded file defines is no reason to refuse the record (ict 0033): it is
 * made with its facility and id alone, marked as not defined, and the report warns.
 */

/** A class or criteria as a record names it. A class's `id` is its code. */
export type Named = { facility: string; id: string }

/** One the CMS holds; in a check, one the upload would make has an id of no row. */
export type Held = { id: string; defined: boolean }

export type HeldRecords = {
  /** By `owned`. */
  byName: Map<string, Held>
  /** By code: classes from before they had a facility, which no ACCriteria.xml has placed yet. */
  unowned: Map<string, Held>
}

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
    select: { facility: true, code: true, defined: true },
    req,
    overrideAccess: true,
  })
  const held: HeldRecords = { byName: new Map(), unowned: new Map() }
  for (const { id, facility, code, defined } of docs) {
    const each = { id, defined: defined === true }
    if (facility) held.byName.set(owned(facility, code), each)
    else held.unowned.set(code, each)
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
      docs.map(({ id, facility, eramId, defined }) => [
        owned(facility, eramId),
        { id, defined: defined === true },
      ]),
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
export async function addPlaceholders(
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
    held.byName.set(name, { id: made, defined: false })
  }
}
