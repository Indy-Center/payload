import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import type { Airport } from '@/payload-types'
import { airportCode, airportsByIdentifier } from '@/routing/airport'
import { databaseOf } from '@/stale-save'
import { context, identifierField } from './adar-upload'
import type { AirportFile } from './airport'
import { CENTER } from './center'
import type { NasrAirportsReport } from './form'
import type { Facility } from './nasr'

/**
 * What the NASR bundle says of the airports the CMS holds (payload decision 0007): the kind and use
 * of each, and, on the first upload, which are shown to pilots. It creates and deletes none. A
 * routing editor may write none of these fields by hand, so they are written past access.
 */

type Held = Partial<
  Pick<Airport, 'id' | 'icao' | 'faa' | 'artcc' | 'facilityKind' | 'publicUse' | 'showToPilots'>
>

/** What else the upload brings, which a check hasn't written. */
type Sent = {
  file: AirportFile | undefined
  /** The identifiers of every airport it creates, those of `file` among them. */
  created: Iterable<string>
}

/** Changes `airports` as the rest of the upload would, so that a check judges what it will find. */
function applySent(airports: Held[], { file, created }: Sent) {
  const byIdentifier = airportsByIdentifier(airports)
  for (const { id, isIcao, artcc } of file?.airports ?? []) {
    const given = { ...(isIcao ? { icao: id } : { faa: id }), artcc }
    const existing = byIdentifier.get(id)
    if (existing) Object.assign(existing, given)
    else {
      airports.push(given)
      byIdentifier.set(id, given)
    }
  }
  for (const id of created) if (!byIdentifier.has(id)) airports.push(identifierField(id))
}

/** How many airports one statement updates. */
const BATCH_SIZE = 1000

/**
 * Stores the kind and use of each airport, in the request's transaction. The first bundle sets them
 * on about 21,000, which take minutes one `payload.update` at a time, so airports of one kind and
 * use are updated together, under Payload. That skips the collection's hooks, which would do
 * nothing here: neither field is part of the code, nor marks the airport as edited.
 */
async function storeKindsAndUses(
  req: PayloadRequest,
  changes: readonly { id: string; facility: Facility }[],
) {
  const { db, table } = await databaseOf(req, 'airports')
  const updatedAt = new Date().toISOString()
  const groups = new Map<string, { facility: Facility; ids: string[] }>()
  for (const { id, facility } of changes) {
    const key = `${facility.facilityKind} ${facility.publicUse}`
    const group = groups.get(key)
    if (group) group.ids.push(id)
    else groups.set(key, { facility, ids: [id] })
  }
  for (const { facility, ids } of groups.values()) {
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      const batch = ids.slice(start, start + BATCH_SIZE).map((id) => sql`${id}`)
      await db.execute(sql`
        UPDATE ${sql.identifier(table)}
        SET "facility_kind" = ${facility.facilityKind},
            "public_use" = ${facility.publicUse},
            "updated_at" = ${updatedAt}
        WHERE "id" IN (${sql.join(batch, sql`, `)})`)
    }
  }
}

/** An airport pilots are to be shown: ZID's, open to the public, with the identifier its page needs. */
const isForPilots = ({ artcc, faa, facilityKind, publicUse }: Held) =>
  artcc === CENTER && facilityKind === 'airport' && publicUse === true && Boolean(faa)

/**
 * Sets the kind and use of every stored airport the bundle has, matched on its FAA identifier, else
 * its ICAO one. The first upload then shows pilots every airport that is for them and records the
 * date in the `adaptation-data` Global. After that the choice is the editors', and the report lists
 * those not shown.
 */
export async function writeFacilities(
  req: PayloadRequest,
  facilities: readonly Facility[],
  dryRun: boolean,
  sent: Sent,
): Promise<NasrAirportsReport> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs } = await req.payload.find({
    collection: 'airports',
    pagination: false,
    select: {
      icao: true,
      faa: true,
      artcc: true,
      facilityKind: true,
      publicUse: true,
      showToPilots: true,
    },
    ...as,
  })
  const airports: Held[] = docs
  if (dryRun) applySent(airports, sent)

  const byFaa = new Map(facilities.map((facility) => [facility.faa, facility]))
  const byIcao = new Map(facilities.flatMap((each) => (each.icao ? [[each.icao, each]] : [])))
  const changes: { id: string; facility: Facility }[] = []
  for (const airport of airports) {
    const facility = byFaa.get(airport.faa ?? '') ?? byIcao.get(airport.icao ?? '')
    if (!facility) continue
    const { facilityKind, publicUse } = facility
    if ((airport.facilityKind ?? null) === facilityKind && airport.publicUse === publicUse) continue
    // In a check, an airport the upload would create has no id.
    changes.push({ id: airport.id ?? '', facility })
    Object.assign(airport, { facilityKind, publicUse })
  }
  if (!dryRun) await storeKindsAndUses(req, changes)

  const updated = changes.length
  const forPilots = airports.filter(isForPilots)
  const notShown = forPilots.filter(({ showToPilots }) => !showToPilots)
  const { pilotAirportsSwitchedOn } = await req.payload.findGlobal({
    slug: 'adaptation-data',
    ...as,
  })
  if (pilotAirportsSwitchedOn) {
    return { updated, switchedOn: null, notShown: notShown.map(airportCode).sort() }
  }

  if (!dryRun) {
    for (const { id } of notShown) {
      await req.payload.update({
        collection: 'airports',
        id: id!,
        data: { showToPilots: true },
        ...as,
      })
    }
    await req.payload.updateGlobal({
      slug: 'adaptation-data',
      data: { pilotAirportsSwitchedOn: new Date().toISOString() },
      ...as,
    })
  }
  return { updated, switchedOn: forPilots.length, notShown: [] }
}
