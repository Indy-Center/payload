import type { PayloadRequest, Where } from 'payload'
import type { User } from '@/payload-types'

/**
 * Editors named on a record itself: a collection whose records list, in an `editors` field, the
 * CIDs of the people who may edit what belongs to them. The account's own `cid` is what matches.
 */
type NamingEditors = 'airports' | 'books'

/** The check on an `editors` field. */
export const cidsOnly = (value: unknown): string | true =>
  ((value ?? []) as string[]).every((cid) => /^\d+$/.test(cid)) ? true : 'A CID is digits only.'

/** The collection's records that list this account's CID, as a `Where`; false when none does. */
export async function recordsNaming(
  req: PayloadRequest,
  collection: NamingEditors,
): Promise<Where | false> {
  const cid = (req.user as Pick<User, 'cid'> | null)?.cid
  if (!cid) return false
  const theirs: Where = { editors: { equals: cid } }
  const { totalDocs } = await req.payload.count({
    collection,
    where: theirs,
    overrideAccess: true,
    req,
  })
  return totalDocs > 0 ? theirs : false
}

/** Ids of the collection's records that list this account's CID. */
export async function idsNaming(req: PayloadRequest, collection: NamingEditors): Promise<string[]> {
  const theirs = await recordsNaming(req, collection)
  if (!theirs) return []
  const { docs } = await req.payload.find({
    collection,
    where: theirs,
    select: {},
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs.map(({ id }) => id)
}
