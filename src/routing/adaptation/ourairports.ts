import { sql } from '@payloadcms/db-postgres'
import { ValidationError, type PayloadRequest } from 'payload'
import { inTransaction } from '@/courseware/edition-actions'
import { airportCode } from '@/routing/airport'
import { databaseOf } from '@/stale-save'
import { context } from './adar-upload'
import { FETCH_FAILED_MESSAGE, type DetailsReport } from './form'

/**
 * The OurAirports lookup (routing decisions 0003, 0004): fills the empty name, state, city, IATA,
 * ICAO and FAA of airports from OurAirports' public list. It runs on its own, never inside the upload's
 * transaction, and a list that can't be fetched leaves everything as it was.
 */

export const OURAIRPORTS_URL = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
export const FETCH_TIMEOUT_MS = 30_000

/** The columns an airport's identifiers are looked for in, best first. */
const MATCH_COLUMNS = ['ident', 'icao_code', 'gps_code', 'local_code'] as const

type Row = Record<string, string>

/**
 * The records of a CSV, read as it arrives: quoted fields may hold commas, doubled quotes and line
 * breaks, and may be split between two chunks.
 */
export async function* csvRecords(chunks: AsyncIterable<string>): AsyncGenerator<string[]> {
  let row: string[] = []
  let field = ''
  let quoted = false
  // A quote seen inside a quoted field: it ends the field unless the next character is another.
  let quoteSeen = false
  for await (const chunk of chunks) {
    for (const char of chunk) {
      if (quoteSeen) {
        quoteSeen = false
        if (char === '"') {
          field += '"'
          continue
        }
        quoted = false
      }
      if (quoted) {
        if (char === '"') quoteSeen = true
        else field += char
      } else if (char === '"' && field === '') quoted = true
      else if (char === ',') {
        row.push(field)
        field = ''
      } else if (char === '\n') {
        row.push(field)
        yield row
        row = []
        field = ''
      } else if (char !== '\r') field += char
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    yield row
  }
}

async function* textOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    yield decoder.decode(value, { stream: true })
  }
  yield decoder.decode()
}

/**
 * The rows of the list that match any of the wanted codes, each wanted code with its best row: the
 * one whose earlier column holds it. Rows of closed airports are skipped. Null if the list can't be
 * fetched or read.
 */
async function matchingRows(wanted: Set<string>): Promise<Map<string, Row> | null> {
  try {
    const response = await fetch(OURAIRPORTS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok || !response.body) return null

    const best = new Map<string, { rank: number; row: Row }>()
    let header: string[] | null = null
    for await (const record of csvRecords(textOf(response.body))) {
      if (!header) {
        header = record
        continue
      }
      const row: Row = {}
      header.forEach((name, index) => (row[name] = record[index] ?? ''))
      if (row.type === 'closed') continue
      MATCH_COLUMNS.forEach((column, rank) => {
        const code = row[column]?.trim().toUpperCase()
        if (!code || !wanted.has(code)) return
        const held = best.get(code)
        if (!held || rank < held.rank) best.set(code, { rank, row })
      })
    }
    if (!header) return null
    return new Map([...best].map(([code, { row }]) => [code, row]))
  } catch {
    return null
  }
}

type Field = 'name' | 'state' | 'city' | 'iata' | 'icao' | 'faa'
type Fill = Partial<Record<Field, string>>

const UNIQUE_FIELDS = ['iata', 'icao', 'faa'] as const
const LABELS = { iata: 'IATA', icao: 'ICAO', faa: 'FAA' } as const

/** What a row would fill: only what the airport lacks, and only what the row gives. */
function candidateFill(airport: Partial<Record<Field, string | null>>, row: Row): Fill {
  const wanted: Record<Field, string> = {
    name: row.name?.trim() ?? '',
    state: /^US-([A-Z]{2})$/.exec(row.iso_region ?? '')?.[1] ?? '',
    city: row.municipality?.trim() ?? '',
    iata: row.iata_code?.trim().toUpperCase() ?? '',
    icao: row.icao_code?.trim().toUpperCase() ?? '',
    faa: row.local_code?.trim().toUpperCase() ?? '',
  }
  const fill: Fill = {}
  for (const field of Object.keys(wanted) as Field[]) {
    if (!airport[field] && wanted[field]) fill[field] = wanted[field]
  }
  return fill
}

/**
 * The airport's details as stored now, its row locked until the request's transaction ends, so that
 * what is found empty is still empty when written: a save made meanwhile waits. Saving a page of the
 * airport doesn't. Undefined if the airport is gone.
 */
async function lockedDetails(
  req: PayloadRequest,
  id: string,
): Promise<Record<Field, string | null> | undefined> {
  const { db, table } = await databaseOf(req, 'airports')
  const { rows } = (await db.execute(sql`
    SELECT "name", "state", "city", "iata", "icao", "faa" FROM ${sql.identifier(table)}
    WHERE "id" = ${id} FOR NO KEY UPDATE`)) as unknown as { rows: Record<Field, string | null>[] }
  return rows[0]
}

/**
 * The lookup that follows a committed upload: whatever goes wrong in it is logged and reported as a
 * list that couldn't be fetched, so the upload's own answer stands (routing 0004). The count of
 * airports without a name isn't known then, and the screen doesn't show it beside the message.
 */
export async function fillAirportDetailsAfterUpload(req: PayloadRequest): Promise<DetailsReport> {
  try {
    return await fillAirportDetails(req)
  } catch (error) {
    req.payload.logger.error({ err: error }, 'The OurAirports lookup after an upload failed.')
    return {
      fetched: false,
      message: FETCH_FAILED_MESSAGE,
      filled: 0,
      missingName: 0,
      skipped: [],
    }
  }
}

/**
 * Fills the airports' empty details from OurAirports and reports how many airports were filled and
 * how many still lack a name. Each airport is read again and written in one transaction, so a detail
 * saved while the list was fetched stays. The writes go through Payload with hooks, so an airport's
 * stored code follows a new identifier, and carry the upload's context flag with no
 * `editedSinceUpload` in their data, so they leave that mark as it was (routing decision 0004). A
 * value that another airport already holds is skipped and listed.
 */
export async function fillAirportDetails(req: PayloadRequest): Promise<DetailsReport> {
  const { docs: airports } = await req.payload.find({
    collection: 'airports',
    pagination: false,
    depth: 0,
    select: { icao: true, faa: true, iata: true, name: true, state: true, city: true },
    req,
    user: req.user,
    overrideAccess: false,
  })
  const lacking = (airport: (typeof airports)[number]) =>
    !airport.name ||
    !airport.state ||
    !airport.city ||
    !airport.iata ||
    !airport.icao ||
    !airport.faa
  const candidates = airports.filter(lacking)
  const missingName = () => airports.filter((airport) => !airport.name).length
  const report: DetailsReport = {
    fetched: true,
    filled: 0,
    missingName: missingName(),
    skipped: [],
  }
  if (candidates.length === 0) return report

  const wanted = new Set(
    candidates.flatMap(({ icao, faa }) => [icao, faa]).filter(Boolean) as string[],
  )
  const rows = await matchingRows(wanted)
  if (!rows) return { ...report, fetched: false, message: FETCH_FAILED_MESSAGE }

  // Who holds each identifier now, so a fill that would break a unique rule is seen before it is tried.
  const held = {
    iata: new Map<string, (typeof airports)[number]>(),
    icao: new Map<string, (typeof airports)[number]>(),
    faa: new Map<string, (typeof airports)[number]>(),
  }
  for (const airport of airports) {
    for (const field of UNIQUE_FIELDS) {
      const value = airport[field]
      if (value) held[field].set(value, airport)
    }
  }

  const fillFor = (airport: (typeof airports)[number]): Fill => {
    const row = (airport.icao && rows.get(airport.icao)) || (airport.faa && rows.get(airport.faa))
    return row ? candidateFill(airport, row) : {}
  }

  /** Writes what the airport still lacks, and returns it. */
  const write = async (airport: (typeof airports)[number]): Promise<Fill> => {
    const stored = await lockedDetails(req, airport.id)
    if (!stored) return {}
    Object.assign(airport, stored)
    const fill = fillFor(airport)
    for (const field of UNIQUE_FIELDS) {
      const value = fill[field]
      if (!value) continue
      const owner = held[field].get(value)
      if (owner && owner.id !== airport.id) {
        report.skipped.push(
          `${airportCode(airport)}: ${LABELS[field]} ${value} is already held by ${airportCode(owner)}`,
        )
        delete fill[field]
      }
    }
    if (Object.keys(fill).length === 0) return fill
    await req.payload.update({
      collection: 'airports',
      id: airport.id,
      data: fill,
      depth: 0,
      req,
      user: req.user,
      // A routing editor, who may run this, may not write `city` by hand.
      overrideAccess: true,
      context,
    })
    return fill
  }

  for (const airport of candidates) {
    // Most airports have nothing to gain from the list, and need no transaction.
    if (Object.keys(fillFor(airport)).length === 0) continue

    let fill: Fill
    try {
      fill = await inTransaction(req, () => write(airport))
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      report.skipped.push(`${airportCode(airport)}: the details could not be saved`)
      continue
    }
    if (Object.keys(fill).length === 0) continue
    for (const field of UNIQUE_FIELDS) {
      const value = fill[field]
      if (value) held[field].set(value, { ...airport, [field]: value })
    }
    Object.assign(airport, fill)
    report.filled += 1
  }
  report.missingName = missingName()
  return report
}
