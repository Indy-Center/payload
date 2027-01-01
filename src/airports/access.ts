/**
 * Who may do what with airports and simulators (payload decision 0007).
 *
 * - Airports: people with `routing:editor` read them, and those of them who hold ZID create and
 *   delete them and keep the routing fields, since every center shares them (ict decision 0033);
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
  type CollectionAfterOperationHook,
  type CollectionBeforeOperationHook,
  type CollectionConfig,
  type FieldAccess,
  type PayloadRequest,
  type Where,
} from 'payload'
import { isBooksEditor } from '@/books/access'
import { mayActAs } from '@/cms-admin'
import { idOf } from '@/courseware/ids'
import { idsNaming, recordsNaming } from '@/named-editors'
import type { Airport, AirportPage, User } from '@/payload-types'
import { keepsSharedData, ROUTING_EDITOR, sharedDataKeepersOnly } from '@/routing/access'

export const AIRPORTS_EDITOR = 'airports:editor'

type Person = Pick<User, 'roles' | 'cid' | 'artccs'> | null | undefined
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

/**
 * Those who may write some field of an airport. Another center's routing editor may write none, and
 * is refused here: with the field rules alone, their save would go through and change nothing.
 */
const keepersOrNamed: Access = ({ req }) =>
  keepsSharedData(person(req)) || mayActAs(person(req), AIRPORTS_EDITOR) || airportsNaming(req)

export const airportAccess: CollectionConfig['access'] = {
  read: editorsOrNamed,
  create: sharedDataKeepersOnly,
  update: keepersOrNamed,
  delete: sharedDataKeepersOnly,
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

const readsPages: Access = async (args) => {
  const { req } = args
  const keeps = await editorsOrNamedOnPages('airport')(args)
  if (keeps === true || !(await writesBookPages(req))) return keeps
  if (typeof keeps === 'object') return { or: [keeps, PUBLISHED] }
  onlyLinking.add(req.user!)
  return PUBLISHED
}

/**
 * Keeps the admin's Airport pages from those who read pages only to link to them. Payload gives
 * this the account alone, which doesn't say whether an airport names it, and can't wait for a
 * lookup, so it goes by what the read rule found: the admin asks that first for every screen.
 */
export const hiddenFromLinkers = ({ user }: { user: unknown }) => onlyLinking.has(user as object)

/** On the arguments of a list `listPublishedToLinkers` reads without the drafts it was asked for. */
const DRAFTS_ASKED = 'draftsAsked'

/**
 * A list with drafts holds each page's newest version alone, so the published rule would drop a
 * published page that has a newer draft. For those who read pages by that rule, the list is read
 * without drafts, so that no search, sort or count is ever made on a draft they may not read. For
 * an airport's named editor among them, `putBackOwnDrafts` then adds their own.
 */
export const listPublishedToLinkers: CollectionBeforeOperationHook = async ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  const { id, draft } = args as { id?: string; draft?: boolean }
  if (operation !== 'read' || overrideAccess || !draft || id) return args
  if (mayActAs(person(req), AIRPORTS_EDITOR) || !(await writesBookPages(req))) return args
  return { ...args, draft: false, [DRAFTS_ASKED]: true }
}

/**
 * Puts the newest draft of each page of an airport that lists their CID in its place in such a
 * list, by a read of that page as the person. Its place, and whether it is listed at all, stay as
 * its stored page has them. Pages of other airports are left as they were read.
 */
export const putBackOwnDrafts: CollectionAfterOperationHook<'airport-pages'> = async ({
  args,
  operation,
  req,
  result,
}) => {
  if (operation !== 'find' || !(DRAFTS_ASKED in args)) return result
  const airports = await idsNaming(req, 'airports')
  if (airports.length === 0 || result.docs.length === 0) return result
  const { docs: own } = await req.payload.find({
    collection: 'airport-pages',
    where: {
      and: [{ id: { in: result.docs.map(({ id }) => id) } }, { airport: { in: airports } }],
    },
    select: {},
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const ids = new Set(own.map(({ id }) => id))
  const { currentDepth, depth, populate, select, showHiddenFields } = args
  const docs = await Promise.all(
    result.docs.map(async (doc) => {
      if (!ids.has(doc.id)) return doc
      const newest = await req.payload.findByID({
        collection: 'airport-pages',
        id: doc.id,
        draft: true,
        currentDepth,
        depth,
        populate,
        select,
        showHiddenFields,
        disableErrors: true,
        user: req.user,
        overrideAccess: false,
        req,
      })
      // Deleted since the list was read.
      if (!newest) return doc
      // What the admin's list adds about who is editing it.
      const { _isLocked, _userEditing } = doc as { _isLocked?: boolean; _userEditing?: unknown }
      return { ...newest, ...('_isLocked' in doc ? { _isLocked, _userEditing } : {}) }
    }),
  )
  return { ...result, docs }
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
    // save without one is refused by the field, and a duplicate has one by `duplicateSaysAirport`.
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

/**
 * Payload asks the create rule about what was sent alone, and fills in the rest from the page being
 * duplicated afterwards. This puts that page's airport in what was sent, for the rule to judge.
 * Being able to read a page is no right to add one to its airport.
 */
export const duplicateSaysAirport: CollectionBeforeOperationHook = async ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  const { data, duplicateFromID } = args as {
    data?: Partial<AirportPage>
    duplicateFromID?: string
  }
  if (operation !== 'create' || overrideAccess || !duplicateFromID || data?.airport !== undefined)
    return args
  const source = await req.payload.findByID({
    collection: 'airport-pages',
    id: duplicateFromID,
    depth: 0,
    select: { airport: true },
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  // One that doesn't exist is refused by Payload before it asks the rule.
  return source ? { ...args, data: { ...data, airport: idOf(source.airport) } } : args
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

/**
 * Whether readers have any of the pages a save is to, among those of the airports that list the
 * person: the save reaches no others, though they may read them to link to.
 */
async function anyPublished(req: PayloadRequest, { id, where }: Pick<PageSave, 'id' | 'where'>) {
  const { totalDocs } = await req.payload.count({
    collection: 'airport-pages',
    where: {
      and: [
        PUBLISHED,
        { airport: { in: await idsNaming(req, 'airports') } },
        id ? { id: { equals: id } } : where!,
      ],
    },
    user: req.user,
    overrideAccess: false,
    req,
  })
  return totalDocs > 0
}

/** On a field, one rule for creating and updating. Reading is the collection's to say. */
const writtenBy = (rule: FieldAccess<Airport>) => ({ create: rule, update: rule })

/** What routing keeps on an airport. */
export const routingFieldAccess = writtenBy(({ req }) => keepsSharedData(person(req)))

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
