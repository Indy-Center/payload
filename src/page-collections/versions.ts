import {
  APIError,
  restoreVersionOperation,
  type CollectionAfterChangeHook,
  type CollectionBeforeOperationHook,
  type CollectionConfig,
  type CollectionSlug,
  type Endpoint,
} from 'payload'
import { revertToPublished } from './revert'

/** The versions a collection of pages with drafts keeps, and restoring one (payload 0007). */

/** How many versions published before the current one are kept. */
const HISTORY = 5

type StoredVersion = { _status?: 'draft' | 'published' | null; updatedAt?: string }

/**
 * Payload's Unpublish button turns the published version itself into the draft, so the next save
 * would lose the text that was live. This gives the draft a version of its own, and puts the
 * published one back as it was. Unpublishing from the list, or under a newer draft, leaves the
 * published version alone, and so does this.
 */
const keepUnpublished: CollectionAfterChangeHook = async ({
  collection,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  // What the save was made to: the newest version, as it was before.
  if (operation !== 'update' || previousDoc._status !== 'published') return doc
  const slug = collection.slug as CollectionSlug
  const { db } = req.payload
  const { docs } = await db.findVersions<StoredVersion>({
    collection: slug,
    where: { parent: { equals: doc.id } },
    sort: '-updatedAt',
    limit: 0,
    pagination: false,
    req,
  })
  const before = +new Date(previousDoc.updatedAt)
  if (docs.some(({ version }) => +new Date(version.updatedAt!) === before)) return doc

  const [draft] = docs
  await db.createVersion({
    autosave: false,
    collectionSlug: slug,
    createdAt: draft.updatedAt,
    parent: doc.id,
    req,
    updatedAt: draft.updatedAt,
    versionData: draft.version,
  })
  await db.updateVersion({
    collection: slug,
    id: draft.id,
    req,
    versionData: {
      createdAt: draft.createdAt,
      latest: false,
      parent: doc.id,
      updatedAt: previousDoc.updatedAt,
      version: previousDoc,
    },
  })
  return doc
}

/**
 * Deletes what a save has made too old: every draft but the newest, once that is older than the
 * published page too, and every published version but the current one and the five before it. An
 * unpublished page has no current one, and keeps the five published last. Payload's `maxPerDoc`
 * can't do this: it deletes by age alone, so a run of drafts would push the published versions out.
 */
const dropOldVersions: CollectionAfterChangeHook = async ({ collection, doc, operation, req }) => {
  if (operation === 'create') return doc
  const slug = collection.slug as CollectionSlug
  const { db } = req.payload
  const { docs: versions } = await db.findVersions<StoredVersion>({
    collection: slug,
    where: { parent: { equals: doc.id } },
    sort: '-updatedAt',
    limit: 0,
    pagination: false,
    req,
  })
  // The page as readers have it, which a save of a draft leaves out of `doc`.
  const stored = await db.findOne<StoredVersion & { id: string }>({
    collection: slug,
    where: { id: { equals: doc.id } },
    req,
  })
  const published = versions.filter(({ version }) => version._status === 'published')
  const current = stored?._status === 'published' ? 1 : 0
  const kept = new Set([versions[0], ...published.slice(0, current + HISTORY)])
  const old = versions.filter((version) => !kept.has(version)).map(({ id }) => id)
  if (old.length > 0) await db.deleteVersions({ collection: slug, where: { id: { in: old } }, req })
  return doc
}

/**
 * Payload restores a version in place of the page readers have unless told to make a draft of it.
 * `restoreAsDraft` tells it for the admin; any other way in has to.
 */
const refuseRestoreInPlace: CollectionBeforeOperationHook = ({ args, operation }) => {
  if (operation === 'restoreVersion' && !(args as { draft?: boolean }).draft)
    throw new APIError('Restore a page as a draft, then publish it.', 400, null, true)
  return args
}

/** Payload's own endpoint for the Versions view, but whatever it sends, the version is a draft. */
const restoreAsDraft: Endpoint = {
  path: '/versions/:id',
  method: 'post',
  handler: async (req) => {
    const { collection, id } = req.routeParams as { collection: CollectionSlug; id: string }
    const doc = await restoreVersionOperation({
      collection: req.payload.collections[collection],
      id,
      draft: true,
      req,
    })
    return Response.json({ ...doc, message: req.t('version:restoredSuccessfully') })
  },
}

/**
 * The settings of a collection of pages with drafts, made anew for each: Payload adds its own to
 * the lists it is given.
 */
export const pageVersions = (): Pick<CollectionConfig, 'versions' | 'hooks' | 'endpoints'> => ({
  // Payload checks nothing on a draft unless told to, and a page's rules hold for its drafts. No
  // number of versions is too many for Payload: `dropOldVersions` says which go.
  versions: { drafts: { validate: true }, maxPerDoc: 0 },
  hooks: {
    afterChange: [keepUnpublished, dropOldVersions],
    beforeOperation: [refuseRestoreInPlace],
  },
  endpoints: [restoreAsDraft, revertToPublished],
})
