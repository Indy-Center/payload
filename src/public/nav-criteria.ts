import type { PayloadRequest } from 'payload'
import { CENTER } from '@/routing/adaptation/center'

/**
 * What `GET /api/routing/v1/nav-criteria` serves: what each navigation criteria requires, with the
 * IERRCriteria release they came from. A contract with ICT: it is written here, not taken from
 * `payload-types` (payload decision 0006, ict decisions 0008 and 0017).
 */
export type PublicNavCriteria = {
  /** The IERRCriteria file they came from; both null before any upload or when not stated. */
  release: { version: string | null; date: string | null }
  criteria: PublicCriteria[]
}

export type PublicCriteria = {
  /** ERAM's id in lower case, such as rnav-departure: the value a route's navRequirements.criteria holds. */
  criteria: string
  /** Item 10a letters; having any one meets this part. Empty means no such condition. */
  equipmentAnyOf: string[]
  /** Item 10a letters, all required. Empty means none. */
  equipmentAllOf: string[]
  /** Item 10b codes; any one. Empty means no such condition. */
  surveillanceAnyOf: string[]
  /** Whether all or any one of `qualifications` is needed. */
  qualificationJoin: 'all' | 'any'
  /** Navigation qualifications, as NAV/RNV expresses them. Empty means none needed. */
  qualifications: { navClass: string; phase: string; level: number }[]
}

/** ZID's criteria that a file defines. The CMS holds every facility's, which this read never carried. */
export async function navCriteriaDocument(req: PayloadRequest): Promise<PublicNavCriteria> {
  const data = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Past access, for the guarded read (payload 0006).
    overrideAccess: true,
    depth: 0,
    select: { ierrcriteria: { releaseVersion: true, releaseDate: true } },
    req,
  })
  const { docs } = await req.payload.find({
    collection: 'nav-criteria',
    overrideAccess: true,
    where: { and: [{ facility: { equals: CENTER } }, { defined: { equals: true } }] },
    pagination: false,
    sort: 'eramId',
    depth: 0,
    req,
  })
  return {
    release: {
      version: data.ierrcriteria?.releaseVersion || null,
      date: data.ierrcriteria?.releaseDate || null,
    },
    criteria: docs.map((record) => ({
      criteria: record.eramId.toLowerCase(),
      equipmentAnyOf: record.equipmentAnyOf ?? [],
      equipmentAllOf: record.equipmentAllOf ?? [],
      surveillanceAnyOf: record.surveillanceAnyOf ?? [],
      // The upload, the only writer, always sets the join and each qualification's three fields.
      qualificationJoin: record.qualificationJoin ?? 'all',
      qualifications: (record.qualifications ?? []).map((qualification) => ({
        navClass: qualification.navClass ?? '',
        phase: qualification.phase ?? '',
        level: qualification.level as number,
      })),
    })),
  }
}
