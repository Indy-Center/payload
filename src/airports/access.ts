/**
 * Who may do what with airports and simulators (payload decision 0007).
 *
 * - Airports: people with `routing:editor` create and delete them and keep the routing fields;
 *   people with `airports:editor` keep what pilots are told, who else may edit it, and which
 *   airports pilots are shown; an account whose CID an airport lists in `editors` reads that
 *   airport alone and keeps its pilot information. The CMS admin does all of it. Nobody else reads
 *   one.
 * - Airport pages: people with `airports:editor` and the CMS admin do everything; an account an
 *   airport lists in `editors` reads, makes and changes that airport's pages, always as drafts: it
 *   neither publishes nor unpublishes. Nobody else reads one.
 * - Simulators: every signed-in CMS account reads them, people with `airports:editor` and the CMS
 *   admin write them, and nobody deletes one: a simulator leaves use by being retired.
 *
 * Payload ignores a field the person saving may not write, and keeps what it held.
 */
import {
  APIError,
  type Access,
  type CollectionBeforeOperationHook,
  type CollectionConfig,
  type FieldAccess,
  type PayloadRequest,
  type Where,
} from 'payload'
import { mayActAs } from '@/cms-admin'
import { idOf } from '@/courseware/ids'
import type { Airport, AirportPage, User } from '@/payload-types'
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

/** Ids of the airports that list this account's CID. */
async function airportIdsNaming(req: PayloadRequest): Promise<string[]> {
  const theirs = await airportsNaming(req)
  if (!theirs) return []
  const { docs } = await req.payload.find({
    collection: 'airports',
    where: theirs,
    select: {},
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs.map(({ id }) => id)
}

const airportsEditorsOnly: Access = ({ req }) => mayActAs(person(req), AIRPORTS_EDITOR)

/**
 * Airports editors on every page; anyone else on the pages of the airports that list their CID.
 * `airportPath` is the way from what is read to its airport.
 */
const editorsOrNamedOnPages =
  (airportPath: string): Access =>
  async ({ req }) => {
    if (mayActAs(person(req), AIRPORTS_EDITOR)) return true
    const ids = await airportIdsNaming(req)
    if (ids.length === 0) return false
    const theirs: Where = { [airportPath]: { in: ids } }
    return theirs
  }

/** A page's airport can't change (its own check), so an update needs no look at where it goes. */
export const airportPageAccess: CollectionConfig['access'] = {
  read: editorsOrNamedOnPages('airport'),
  // Payload lets every account read versions unless told otherwise.
  readVersions: editorsOrNamedOnPages('version.airport'),
  create: async ({ req, data }) => {
    if (mayActAs(person(req), AIRPORTS_EDITOR)) return true
    const ids = await airportIdsNaming(req)
    // With no airport yet, whether they may make any page: the admin asks, to offer "Create new". A
    // save without one is refused by the field.
    const airport = idOf((data as Partial<AirportPage> | undefined)?.airport)
    return airport ? ids.includes(airport) : ids.length > 0
  },
  // The admin asks with `published` to offer Publish and Unpublish. A named editor who sends one
  // anyway is refused by `namedEditorsSaveDrafts`, which says why.
  update: (args) =>
    (args.data as Partial<AirportPage> | undefined)?._status === 'published'
      ? airportsEditorsOnly(args)
      : editorsOrNamedOnPages('airport')(args),
  delete: airportsEditorsOnly,
}

/** The arguments of a save, of one page by `id` or of those that match `where`. */
type PageSave = {
  id?: string
  where?: Where
  data?: Partial<AirportPage>
  draft?: boolean
  unpublishAllLocales?: boolean
}

/**
 * Every save by an airport's named editor is a draft, whether or not it says so: Payload writes any
 * other over the page readers have. One that says it publishes or unpublishes is refused.
 */
export const namedEditorsSaveDrafts: CollectionBeforeOperationHook = async ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  if (overrideAccess || (operation !== 'create' && operation !== 'update')) return args
  // An account no airport lists is refused by the collection's access.
  if (mayActAs(person(req), AIRPORTS_EDITOR) || !(await airportsNaming(req))) return args

  const { id, where, data, draft, unpublishAllLocales } = args as PageSave
  // Payload's Unpublish is a save with the status `draft` that isn't itself a draft.
  const unpublishes = unpublishAllLocales || (data?._status === 'draft' && !draft)
  const refused =
    data?._status === 'published' ||
    (operation === 'update' && unpublishes && (await anyPublished(req, { id, where })))
  if (refused)
    throw new APIError('An airport editor publishes pages. Save it as a draft.', 403, null, true)
  return { ...args, draft: true, unpublishAllLocales: false }
}

/** Whether readers have any of the pages a save is to, among those the person may read. */
async function anyPublished(req: PayloadRequest, { id, where }: Pick<PageSave, 'id' | 'where'>) {
  const { totalDocs } = await req.payload.count({
    collection: 'airport-pages',
    where: { and: [{ _status: { equals: 'published' } }, id ? { id: { equals: id } } : where!] },
    user: req.user,
    overrideAccess: false,
    req,
  })
  return totalDocs > 0
}

/** On a field, one rule for creating and updating. Reading is the collection's to say. */
const writtenBy = (rule: FieldAccess<Airport>) => ({ create: rule, update: rule })

/** What routing keeps on an airport. */
export const routingFieldAccess = writtenBy(({ req }) => mayActAs(person(req), ROUTING_EDITOR))

/** Which airports pilots are shown, and who else may edit one. */
export const airportsEditorFieldAccess = writtenBy(({ req }) =>
  mayActAs(person(req), AIRPORTS_EDITOR),
)

/** Whether someone keeps what pilots are told of this airport, its pages among it. */
export const keepsPilotInformation = (
  someone: Person,
  airport: Pick<Partial<Airport>, 'editors'> | undefined,
): boolean =>
  mayActAs(someone, AIRPORTS_EDITOR) ||
  Boolean(someone?.cid && airport?.editors?.includes(someone.cid))

/** What pilots are told. `doc` is the stored airport: a CID sent with the save doesn't count. */
export const pilotFieldAccess = writtenBy(({ req, doc }) => keepsPilotInformation(person(req), doc))

/** What only an upload writes, past access. */
export const uploadFieldAccess = writtenBy(() => false)
