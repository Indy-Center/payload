/**
 * Who may do what with airports and simulators (payload decision 0007).
 *
 * - Airports: people with `routing:editor` create and delete them and keep the routing fields;
 *   people with `airports:editor` keep what pilots are told, who else may edit it, and which
 *   airports pilots are shown; an account whose CID an airport lists in `editors` reads that
 *   airport alone and keeps its pilot information. The CMS admin does all of it. Nobody else reads
 *   one.
 * - Simulators: every signed-in CMS account reads them, people with `airports:editor` and the CMS
 *   admin write them, and nobody deletes one: a simulator leaves use by being retired.
 *
 * Payload ignores a field the person saving may not write, and keeps what it held.
 */
import type { Access, CollectionConfig, FieldAccess, PayloadRequest, Where } from 'payload'
import { mayActAs } from '@/cms-admin'
import type { Airport, User } from '@/payload-types'
import { editorsOnly, ROUTING_EDITOR } from '@/routing/access'

export const AIRPORTS_EDITOR = 'airports:editor'

type Person = Pick<User, 'roles' | 'cid'> | null | undefined
const person = (req: PayloadRequest) => req.user as Person

export const simulatorAccess: CollectionConfig['access'] = {
  read: ({ req }) => Boolean(req.user),
  create: ({ req }) => mayActAs(person(req), AIRPORTS_EDITOR),
  update: ({ req }) => mayActAs(person(req), AIRPORTS_EDITOR),
  delete: () => false,
}

/** The airports that list this account's CID, as a `Where`; false when none does. */
export async function airportsNaming(req: PayloadRequest): Promise<Where | false> {
  const cid = person(req)?.cid
  if (!cid) return false
  const theirs: Where = { editors: { equals: cid } }
  const { totalDocs } = await req.payload.count({
    collection: 'airports',
    where: theirs,
    overrideAccess: true,
    req,
  })
  return totalDocs > 0 ? theirs : false
}

/**
 * Both kinds of editor on every airport; anyone else on the airports that list their CID, and
 * refused when none does, so that the admin offers them no empty list.
 */
const editorsOrNamed: Access = ({ req }) =>
  mayActAs(person(req), ROUTING_EDITOR, AIRPORTS_EDITOR) || airportsNaming(req)

export const airportAccess: CollectionConfig['access'] = {
  read: editorsOrNamed,
  create: editorsOnly,
  update: editorsOrNamed,
  delete: editorsOnly,
}

/** On a field, one rule for creating and updating. Reading is the collection's to say. */
const writtenBy = (rule: FieldAccess<Airport>) => ({ create: rule, update: rule })

/** What routing keeps on an airport. */
export const routingFieldAccess = writtenBy(({ req }) => mayActAs(person(req), ROUTING_EDITOR))

/** Which airports pilots are shown, and who else may edit one. */
export const airportsEditorFieldAccess = writtenBy(({ req }) =>
  mayActAs(person(req), AIRPORTS_EDITOR),
)

/** What pilots are told. `doc` is the stored airport: a CID sent with the save doesn't count. */
export const pilotFieldAccess = writtenBy(({ req, doc }) => {
  if (mayActAs(person(req), AIRPORTS_EDITOR)) return true
  const cid = person(req)?.cid
  return Boolean(cid && doc?.editors?.includes(cid))
})

/** What only an upload writes, past access. */
export const uploadFieldAccess = writtenBy(() => false)
