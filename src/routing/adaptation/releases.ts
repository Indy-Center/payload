import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { databaseOf } from '@/stale-save'
import { context } from './adar-upload'
import type { CenterFileKey, Release, ReleaseKey } from './form'

/**
 * Records in the `adaptation-data` Global the release each file was uploaded from. Only an upload
 * writes it: nobody may through the API, so these go past access.
 */

/**
 * Makes uploads that write the Global wait for each other, until the request's transaction ends. A
 * save of a Global writes back every field as it was read, so of two at once one could otherwise put
 * back the release the other, perhaps another center's, had just replaced.
 */
async function lockReleases(req: PayloadRequest) {
  const { db, table } = await databaseOf(req, 'adaptation-data')
  await db.execute(sql`SELECT 1 FROM ${sql.identifier(table)} FOR UPDATE`)
}

const stampOf = (req: PayloadRequest, release: Release) => ({
  releaseVersion: release.version,
  releaseDate: release.date,
  uploadedAt: new Date().toISOString(),
  uploadedBy: req.user?.id ?? null,
})

/** The release one of `RELEASES`, which every center shares, was uploaded from. */
export async function recordRelease(req: PayloadRequest, key: ReleaseKey, release: Release) {
  await lockReleases(req)
  await req.payload.updateGlobal({
    slug: 'adaptation-data',
    data: { [key]: stampOf(req, release) },
    depth: 0,
    req,
    overrideAccess: true,
    context,
  })
}

/** The release a center's own file was uploaded from, in place of that center's last one. */
export async function recordCenterRelease(
  req: PayloadRequest,
  artcc: string,
  file: CenterFileKey,
  release: Release,
) {
  await lockReleases(req)
  const { centerReleases } = await req.payload.findGlobal({
    slug: 'adaptation-data',
    select: { centerReleases: true },
    depth: 0,
    req,
    overrideAccess: true,
  })
  const others = (centerReleases ?? []).filter(
    (entry) => entry.artcc !== artcc || entry.file !== file,
  )
  await req.payload.updateGlobal({
    slug: 'adaptation-data',
    data: { centerReleases: [...others, { artcc, file, ...stampOf(req, release) }] },
    depth: 0,
    req,
    overrideAccess: true,
    context,
  })
}
