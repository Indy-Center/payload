import { sql } from '@payloadcms/db-postgres'
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from 'payload'
import { hasText } from '@/has-text'
import type { Airport } from '@/payload-types'
import { airportCode } from '@/routing/airport'
import { databaseOf } from '@/stale-save'

/** What an airport does for its pages (payload decision 0007). */

/** Where the library shows an airport's page. */
export const airportPagePath = (faa: string, slug: string) => `/pilots/${faa.toLowerCase()}/${slug}`

/**
 * Rewrites the path of every page of the airport and of every version kept, each from its own slug,
 * under Payload: saving a page would add a version, and could only start from its newest draft.
 * `updatedAt` stays, so versions keep their order and an open form can still be saved.
 */
async function rewritePaths(req: PayloadRequest, airport: string, faa: string) {
  const { adapter, db, table } = await databaseOf(req, 'airport-pages')
  const versions = adapter.tableNameMap.get('_airport_pages_v')
  if (!versions) throw new Error('The database has no table for the versions of airport pages.')
  const start = airportPagePath(faa, '')
  await db.execute(sql`
    UPDATE ${sql.identifier(table)} SET "path" = ${start}::text || "slug"
    WHERE "airport_id" = ${airport}`)
  await db.execute(sql`
    UPDATE ${sql.identifier(versions)} SET "version_path" = ${start}::text || "version_slug"
    WHERE "version_airport_id" = ${airport}`)
}

/**
 * Keeps the paths of an airport's pages in step with its FAA identifier, whoever changes it: a
 * person, the adaptation upload or the OurAirports lookup. An airport left without one leaves them.
 */
export const pagesFollowFaa: CollectionAfterChangeHook<Airport> = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  // From `data`, because `doc` holds only the fields the save asked for.
  const { faa } = data
  if (operation === 'update' && hasText(faa) && faa !== previousDoc.faa)
    await rewritePaths(req, doc.id, faa)
  return doc
}

/** Refuses to delete an airport that has pages, whatever their status. */
export const refuseDeleteWithPages: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { totalDocs } = await req.payload.count({
    collection: 'airport-pages',
    where: { airport: { equals: id } },
    overrideAccess: true,
    req,
  })
  if (totalDocs === 0) return
  const airport = await req.payload.findByID({
    collection: 'airports',
    id,
    depth: 0,
    overrideAccess: true,
    req,
  })
  throw new APIError(
    `${airportCode(airport)} has ${totalDocs} pages. Delete or move them first.`,
    400,
    null,
    true,
  )
}
