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
 *   neither publishes nor unpublishes. People with `books:editor`, and those a book lists in its
 *   `editors`, read the published ones, to link to. Nobody else reads one.
 * - Simulators: every signed-in CMS account reads them, people with `airports:editor` and the CMS
 *   admin write them, and nobody deletes one: a simulator leaves use by being retired.
 *
 * Payload ignores a field the person saving may not write, and keeps what it held.
 */
import {
  APIError,
  type Access,
  type CollectionBeforeOperationHook,
  type CollectionBeforeReadHook,
  type CollectionConfig,
  type FieldAccess,
  isolateObjectProperty,
  NotFound,
  type PayloadRequest,
  type Where,
} from 'payload'
import { isBooksEditor } from '@/books/access'
import { mayActAs } from '@/cms-admin'
import { idOf } from '@/courseware/ids'
import { idsNaming, recordsNaming } from '@/named-editors'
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
export const airportsNaming = (req: PayloadRequest) => recordsNaming(req, 'airports')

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

const airportsEditorsOnly: Access = ({ req }) => mayActAs(person(req), AIRPORTS_EDITOR)

/**
 * Airports editors on every page; anyone else on the pages of the airports that list their CID.
 * `airportPath` is the way from what is read to its airport.
 */
const editorsOrNamedOnPages =
  (airportPath: string): Access =>
  async ({ req }) => {
    if (mayActAs(person(req), AIRPORTS_EDITOR)) return true
    const ids = await idsNaming(req, 'airports')
    if (ids.length === 0) return false
    const theirs: Where = { [airportPath]: { in: ids } }
    return theirs
  }

const PUBLISHED: Where = { _status: { equals: 'published' } }

/** Whether they write books' pages, and so may read a published airport page, to link to it. */
const writesBookPages = async (req: PayloadRequest) =>
  isBooksEditor(req) || Boolean(await recordsNaming(req, 'books'))

/** The accounts whose read of pages was last found to be for links alone; one object a request. */
const onlyLinking = new WeakSet<object>()

/**
 * Where `listPublishedToLinkers` leaves, in the context of one list alone, the ids of the pages
 * that list holds as drafts and gives as published.
 */
const GIVEN_AS_PUBLISHED = 'airportPagesGivenAsPublished'
const givenAsPublished = (req: PayloadRequest) =>
  (req.context[GIVEN_AS_PUBLISHED] as string[] | undefined) ?? []

const readsPages: Access = async (args) => {
  const { req } = args
  const keeps = await editorsOrNamedOnPages('airport')(args)
  if (keeps === true || !(await writesBookPages(req))) return keeps
  if (typeof keeps === 'object') {
    const ids = givenAsPublished(req)
    return { or: [keeps, PUBLISHED, ...(ids.length > 0 ? [{ id: { in: ids } }] : [])] }
  }
  onlyLinking.add(req.user!)
  return PUBLISHED
}

/**
 * Keeps the admin's Airport pages from those who read pages only to link to them. Payload gives
 * this the account alone, which doesn't say whether an airport names it, and can't wait for a
 * lookup, so it goes by what the read rule found: the admin asks that first for every screen.
 */
export const hiddenFromLinkers = ({ user }: { user: unknown }) => onlyLinking.has(user as object)

/**
 * A list with drafts holds each page's newest version alone, so the published rule would drop a
 * published page that has a newer draft. For those who read pages by that rule alone, the list is
 * of the pages as readers have them. For an airport's named editor who also reads by it, the list
 * keeps its drafts, takes in such pages of other airports too when what readers have matches, and
 * `givePublished` puts that in the draft's place. They sort where their newest version would.
 */
export const listPublishedToLinkers: CollectionBeforeOperationHook = async ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  const { id, draft, where } = args as { id?: string; draft?: boolean; where?: Where }
  if (operation !== 'read' || overrideAccess || !draft || id) return args
  if (mayActAs(person(req), AIRPORTS_EDITOR) || !(await writesBookPages(req))) return args
  const own = await idsNaming(req, 'airports')
  if (own.length === 0) return { ...args, draft: false }

  const all = { collection: 'airport-pages', select: {}, depth: 0, pagination: false, req } as const
  const { docs: live } = await req.payload.find({
    ...all,
    where: { and: [PUBLISHED, { airport: { not_in: own } }, ...(where ? [where] : [])] },
    user: req.user,
    overrideAccess: false,
  })
  if (live.length === 0) return args
  const { docs: redrafted } = await req.payload.find({
    ...all,
    draft: true,
    where: { and: [{ id: { in: live.map(({ id }) => id) } }, { _status: { equals: 'draft' } }] },
    overrideAccess: true,
  })
  if (redrafted.length === 0) return args

  const ids = redrafted.map(({ id }) => id)
  // A context of its own, so that no other read of the request is given these.
  const alone = isolateObjectProperty(req, 'context')
  alone.context = { ...req.context, [GIVEN_AS_PUBLISHED]: ids }
  return {
    ...args,
    req: alone,
    // With no `where`, the list already takes in every page the read rule allows.
    ...(where ? { where: { or: [where, { id: { in: ids } }] } } : {}),
  }
}

/** Gives a page `listPublishedToLinkers` let in as a draft as readers have it. */
export const givePublished: CollectionBeforeReadHook = async ({ doc, req }) => {
  if (!givenAsPublished(req).includes(doc.id)) return doc
  const published = await req.payload.db.findOne<AirportPage>({
    collection: 'airport-pages',
    where: { and: [{ id: { equals: doc.id } }, PUBLISHED] },
    req,
  })
  // Unpublished since the list was read: refused, never given as the draft.
  if (!published) throw new NotFound(req.t)
  // What the admin's list adds about who is editing it.
  const { _isLocked, _userEditing } = doc
  return { ...published, ...('_isLocked' in doc ? { _isLocked, _userEditing } : {}) }
}

/** A page's airport can't change (its own check), so an update needs no look at where it goes. */
export const airportPageAccess: CollectionConfig['access'] = {
  read: readsPages,
  // Payload lets every account read versions unless told otherwise.
  readVersions: editorsOrNamedOnPages('version.airport'),
  create: async ({ req, data }) => {
    if (mayActAs(person(req), AIRPORTS_EDITOR)) return true
    const ids = await idsNaming(req, 'airports')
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
