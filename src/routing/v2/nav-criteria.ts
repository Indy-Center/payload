import type { PayloadRequest } from 'payload'
import { notEnded } from '@/public/routes'

/**
 * What `GET /api/routing/v2/nav-criteria` serves: the navigation criteria the v2 `adars` and `adrs`
 * name, in the file's terms. A contract with ICT, written here and not taken from `payload-types`.
 */
export type NavCriteriaV2 = {
  /** The IERRCriteria.xml every center shares; both null before any upload or when not stated. */
  release: {
    version: string | null
    /** `YYYY-MM-DD` as the file states it. */
    date: string | null
  }
  criteria: NavCriterionV2[]
}

/** A criteria, known by its facility and id together. */
export type NavCriterionV2 = {
  /** The center that owns the criteria. */
  facility: string
  /** As the file writes it. */
  id: string
  /**
   * False for one a record names that the last uploaded file doesn't define: every field below is
   * then empty or null.
   */
  defined: boolean
  /**
   * The equipment group, whose center may not be the criteria's. Null on a criteria stored before the
   * CMS kept that center, until the next upload of an `IERRCriteria.xml`.
   */
  group: { facility: string; id: string } | null
  /** Item 10a letters; any one meets this part. Empty where the group has no such list. */
  icaoCommNavList: string[]
  /** Item 10a letters, all required. Empty where the group has no such list. */
  corequisiteIcaoCommNavList: string[]
  /**
   * Item 10b codes as the file writes them, in one string. Null where the group has none, and, as
   * `group` is, on a criteria stored before the CMS kept it.
   */
  icaoSurvList: string | null
  navQualification: {
    conjunction: 'AND' | 'OR'
    data: {
      routeNavMethod: string
      routeNavClass: string
      routeNavPhase: string
      /** Nautical miles. */
      routeNavLevel: number
    }[]
  } | null
  /**
   * Codes a flight plan files in `NAV/`. Empty where the criteria has none, and, as `group` is null,
   * on one stored before the CMS kept them.
   */
  advancedNavCapabilityList: string[]
}

/** Every criteria a served route or ADR names, whichever facility's, whether or not it is defined. */
export async function navCriteriaV2(req: PayloadRequest): Promise<NavCriteriaV2> {
  // Past access: a guarded read answers an app's token, with no account whose access to check.
  const as = { overrideAccess: true, depth: 0, req } as const
  const { ierrcriteria } = await req.payload.findGlobal({
    slug: 'adaptation-data',
    select: { ierrcriteria: { releaseVersion: true, releaseDate: true } },
    ...as,
  })
  const { docs: routes } = await req.payload.find({
    collection: 'adars',
    where: notEnded(new Date()),
    select: { navRequirements: true },
    pagination: false,
    ...as,
  })
  const { docs: adrs } = await req.payload.find({
    collection: 'adrs',
    select: { navRequirements: true },
    pagination: false,
    ...as,
  })
  const named = new Set(
    [...routes, ...adrs].flatMap(({ navRequirements }) =>
      (navRequirements ?? []).map(({ criteria }) => criteria),
    ),
  )
  const { docs } = await req.payload.find({
    collection: 'nav-criteria',
    where: { id: { in: [...named] } },
    sort: ['eramId', 'facility'],
    pagination: false,
    ...as,
  })

  return {
    release: {
      version: ierrcriteria?.releaseVersion || null,
      date: ierrcriteria?.releaseDate || null,
    },
    criteria: docs.map((stored): NavCriterionV2 => {
      // One the file has dropped keeps its old contents in the store, which no longer hold.
      const contents: Partial<typeof stored> = stored.defined ? stored : {}
      const { group, groupFacility, qualificationJoin, qualifications } = contents
      return {
        facility: stored.facility,
        id: stored.eramId,
        defined: stored.defined ?? false,
        group: group && groupFacility ? { facility: groupFacility, id: group } : null,
        icaoCommNavList: contents.equipmentAnyOf ?? [],
        corequisiteIcaoCommNavList: contents.equipmentAllOf ?? [],
        icaoSurvList: contents.surveillanceList || null,
        // The store gives a criteria that has no qualification a join too.
        navQualification: qualifications?.length
          ? {
              conjunction: qualificationJoin === 'any' ? 'OR' : 'AND',
              data: qualifications.map(({ method, navClass, phase, level }) => ({
                routeNavMethod: method ?? '',
                routeNavClass: navClass ?? '',
                routeNavPhase: phase ?? '',
                // The upload, the only writer, refuses a file with a level that isn't a number.
                routeNavLevel: level!,
              })),
            }
          : null,
        advancedNavCapabilityList: contents.advancedNavCapabilityList ?? [],
      }
    }),
  }
}
