/**
 * Who may do what with routing data (routing decision 0001, ict decision 0033). Nobody but people
 * with `routing:editor` and the CMS admin reads or writes any of it through the CMS's API.
 *
 * - ADAR routes: a routing editor makes, reads, changes and deletes those of the centers in their
 *   `artccs`, and the CMS admin every center's.
 * - ADRs: read by the same rule. Only an upload writes them, past access. An upload of `ADAR.xml` or
 *   `ADR.xml` is itself taken only from someone who keeps the file's center.
 * - Aircraft classes: every routing editor reads them. Every center shares them, so only those who
 *   hold ZID, and the CMS admin, make, change and delete them.
 * - The rest: every routing editor reads them, and only an upload writes them, past access.
 *
 * Airports have rules of their own, in `src/airports/access.ts`.
 */
import type { Access, CollectionConfig } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import type { User } from '@/payload-types'
import { CENTER } from '@/routing/adaptation/center'

export const ROUTING_EDITOR = 'routing:editor'

export const editorsOnly: Access = ({ req }) => mayActAs(req.user as RoleHolder, ROUTING_EDITOR)

export const routingAccess: CollectionConfig['access'] = {
  read: editorsOnly,
  create: editorsOnly,
  update: editorsOnly,
  delete: editorsOnly,
}

type Person = Pick<User, 'roles' | 'artccs'> | null | undefined

/** The centers whose records they keep; `all` for the CMS admin. */
export function centersKept(someone: Person): 'all' | string[] {
  if (mayActAs(someone)) return 'all'
  return mayActAs(someone, ROUTING_EDITOR) ? (someone?.artccs ?? []) : []
}

export function keepsCenter(someone: Person, artcc: string): boolean {
  const centers = centersKept(someone)
  return centers === 'all' || centers.includes(artcc)
}

/** The center that keeps the data every center shares: Indy Center. */
export const SHARED_DATA_CENTER = CENTER

/**
 * Whether they keep the data every center shares, such as the airports and the national files: a
 * routing editor of Indy Center's, or the CMS admin.
 */
export const keepsSharedData = (someone: Person): boolean =>
  keepsCenter(someone, SHARED_DATA_CENTER)

export const sharedDataKeepersOnly: Access = ({ req }) => keepsSharedData(req.user as Person)

export const aircraftClassAccess: CollectionConfig['access'] = {
  read: editorsOnly,
  create: sharedDataKeepersOnly,
  update: sharedDataKeepersOnly,
  delete: sharedDataKeepersOnly,
}

/** The records of their centers; refused with none, so that the admin offers them no empty list. */
const ownCenters: Access = ({ req }) => {
  const centers = centersKept(req.user as Person)
  if (centers === 'all') return true
  return centers.length > 0 && { artcc: { in: centers } }
}

/**
 * A new route's center is checked by its `artcc` field, which says why it refuses one. That field
 * can't change afterwards, so an update needs no look at where the route goes.
 */
export const adarAccess: CollectionConfig['access'] = {
  read: ownCenters,
  create: editorsOnly,
  update: ownCenters,
  delete: ownCenters,
}

export const adrAccess: CollectionConfig['access'] = {
  read: ownCenters,
  create: () => false,
  update: () => false,
  delete: () => false,
}
