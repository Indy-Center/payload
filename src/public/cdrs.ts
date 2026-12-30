import type { PayloadRequest, Where } from 'payload'
import { upper } from './routes'

/**
 * What `GET /api/public/v1/cdrs` serves: the FAA's coded departure routes departing Indy Center,
 * with when their file was uploaded. A contract with apps we don't deploy: it is written here, not
 * taken from `payload-types` (payload decision 0005, ict decisions 0008, 0014 and 0023).
 */
export type PublicCdrs = {
  /** The FAA file the CDRs came from. */
  file: {
    /** ISO 8601 UTC: when the file was last uploaded; null before the first upload. */
    uploadedAt: string | null
  }
  cdrs: PublicCdr[]
}

export type PublicCdr = {
  /** The FAA's eight-character code, such as XAAXBBQ1. */
  code: string
  /** Airport codes as the FAA gives them (ICAO). */
  departure: string
  arrival: string
  departureFix: string | null
  /** As the FAA gives it: space-separated, with the airports at each end. */
  routeString: string
  /** True when the FAA requires coordination before the route is used. */
  coordinationRequired: boolean
  /** 1 basic navigation, 2 RNAV departure or arrival procedures, 3 Q-routes; null when the file doesn't say. */
  navEquipment: 1 | 2 | 3 | null
}

/** Every CDR, narrowed by `departure` and `arrival` when given. */
export async function cdrsDocument(req: PayloadRequest): Promise<PublicCdrs> {
  const and: Where[] = []
  for (const [field, value] of [
    ['origin', req.query?.departure],
    ['destination', req.query?.arrival],
  ] as const) {
    const code = upper(value)
    if (code) and.push({ [field]: { equals: code } })
  }

  const data = await req.payload.findGlobal({
    slug: 'adaptation-data',
    // Past access, for the public read (payload 0005) and the guarded one (payload 0006).
    overrideAccess: true,
    depth: 0,
    select: { cdrs: { uploadedAt: true } },
    req,
  })
  const { docs } = await req.payload.find({
    collection: 'cdrs',
    overrideAccess: true,
    where: { and },
    pagination: false,
    sort: 'code',
    depth: 0,
    req,
  })

  return {
    file: { uploadedAt: data.cdrs?.uploadedAt || null },
    cdrs: docs.map((record): PublicCdr => ({
      code: record.code,
      departure: record.origin,
      arrival: record.destination,
      departureFix: record.departureFix || null,
      routeString: record.routeString,
      coordinationRequired: record.coordinationRequired,
      navEquipment: navEquipment(record.navEquipment),
    })),
  }
}

/** The stored field is a number; only the FAA's three are served. */
const navEquipment = (value: number | null | undefined): PublicCdr['navEquipment'] =>
  value === 1 || value === 2 || value === 3 ? value : null
