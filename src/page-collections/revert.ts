import { isDeepStrictEqual } from 'node:util'
import { sql } from '@payloadcms/db-postgres'
import { Locked, type CollectionSlug, type Endpoint, type PayloadRequest } from 'payload'
import { inTransaction } from '@/courseware/edition-actions'
import { databaseOf } from '@/stale-save'

/**
 * "Revert to published" on a page with drafts (payload decision 0007). Payload's button reads the
 * published page and sends it back as a save. Taken as one, it is refused as stale, because a newer
 * draft has been saved since, and refused to those who may not publish. It is neither: it discards
 * the newer draft, and readers' page and the published versions stay untouched.
 */

type Sent = Record<string, unknown>

/** The published page the button sends: a save of a whole page that says nothing in its address. */
async function sentPage(req: PayloadRequest): Promise<Sent | null> {
  const { draft, autosave, unpublishAllLocales } = req.query
  if (draft || autosave || unpublishAllLocales) return null
  if (!req.headers.get('Content-Type')?.startsWith('application/json')) return null
  // From a copy: Payload's own handler reads the body again if this is any other save.
  const sent = (await req.clone!()
    .json()
    .catch(() => null)) as Sent | null
  return sent?._status === 'published' ? sent : null
}

/** Whether the person may save a draft of the page, and so may discard one. */
async function maySaveDraft(req: PayloadRequest, slug: CollectionSlug, id: string) {
  const { update } = req.payload.collections[slug].config.access
  const may = await update({ req, id, data: { _status: 'draft' } })
  if (typeof may === 'boolean') return may
  const { totalDocs } = await req.payload.count({
    collection: slug,
    where: { and: [{ id: { equals: id } }, may] },
    overrideAccess: true,
    req,
  })
  return totalDocs > 0
}

/** How long Payload's lock on a record someone is editing holds, in seconds, unless set. */
const LOCK_SECONDS = 300

/** Refuses while someone else has the page open and is changing it, as Payload refuses a save. */
async function refuseLocked(req: PayloadRequest, slug: CollectionSlug, id: string) {
  const { lockDocuments } = req.payload.collections[slug].config
  if (lockDocuments === false) return
  const seconds = typeof lockDocuments === 'object' ? lockDocuments.duration : LOCK_SECONDS
  const { docs } = await req.payload.find({
    collection: 'payload-locked-documents',
    where: {
      and: [
        { 'document.relationTo': { equals: slug } },
        { 'document.value': { equals: id } },
        { updatedAt: { greater_than: new Date(Date.now() - seconds * 1000).toISOString() } },
      ],
    },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  if (docs.some(({ user }) => user.value !== req.user?.id))
    throw new Locked(
      `Document with ID ${id} is currently locked by another user and cannot be updated.`,
    )
}

/**
 * Discards the page's newer draft if what was sent is the page exactly as readers have it, and
 * returns that page; otherwise null, with nothing done. A form opened before the draft was saved
 * sends something else, and is still refused as stale.
 */
async function discardDraft(req: PayloadRequest, slug: CollectionSlug, id: string, sent: Sent) {
  const { payload } = req
  const { db, table } = await databaseOf(req, slug)
  // The lock every save takes first, so none lands between this look and what follows. The id is
  // compared as text: one that is no id at all is for Payload's own save to refuse.
  await db.execute(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE "id"::text = ${id} FOR UPDATE`)
  const published = await payload.findByID({
    collection: slug,
    id,
    depth: 0,
    disableErrors: true,
    user: req.user,
    overrideAccess: false,
    req,
  })
  if (!published || !isDeepStrictEqual(JSON.parse(JSON.stringify(published)), sent)) return null
  if (!(await maySaveDraft(req, slug, id))) return null

  const { docs: versions } = await payload.db.findVersions<{ _status?: string }>({
    collection: slug,
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    limit: 0,
    pagination: false,
    req,
  })
  const current = versions.find(({ version }) => version._status === 'published')
  const drafts = versions.filter(({ version }) => version._status === 'draft')
  if (!current || drafts.length === 0) return published
  await refuseLocked(req, slug, id)
  await payload.db.deleteVersions({
    collection: slug,
    where: { id: { in: drafts.map((draft) => draft.id) } },
    req,
  })
  // The published version is the newest again, which is what the next save is made to.
  const { createdAt, updatedAt, version } = current
  await payload.db.updateVersion({
    collection: slug,
    id: current.id,
    versionData: { createdAt, updatedAt, parent: id, latest: true, version },
    req,
  })
  return published
}

/** In place of Payload's own save of a page by its id, which it hands every other save on to. */
export const revertToPublished: Endpoint = {
  path: '/:id',
  method: 'patch',
  handler: async (req) => {
    const { collection, id } = req.routeParams as { collection: CollectionSlug; id: string }
    const sent = await sentPage(req)
    const doc = sent && (await inTransaction(req, () => discardDraft(req, collection, id, sent)))
    if (doc) return Response.json({ doc, message: req.t('general:updatedSuccessfully') })

    // Payload adds its own endpoints after a collection's, so its save is the last at this address.
    const saves = (req.payload.collections[collection].config.endpoints || []).filter(
      ({ path, method }) => path === revertToPublished.path && method === revertToPublished.method,
    )
    return saves[saves.length - 1].handler(req)
  },
}
