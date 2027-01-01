import type { Cdr } from '@/payload-types'
import { csvLines, readCsv } from './csv'
import { NotThatFile } from './not-that-file'

/**
 * The FAA's CDR file, read for the CDRs departing one center (ict 0013, 0023): the rows whose
 * `DCNTR` is its id. Other centers' rows and incomplete ones are skipped and counted, and of two
 * rows with one code the last wins. The file names no release. It comes as `codedswap_db.csv`, or
 * as the `CDR.csv` of the NASR bundle, which has the same columns and then `Length`.
 */

export type CdrRecord = Required<Omit<Cdr, 'id' | 'createdAt' | 'updatedAt'>>

export type CdrFile = {
  cdrs: CdrRecord[]
  /** How many of the file's rows are not kept. */
  skipped: number
}

const HEADER = 'RCode,Orig,Dest,DepFix,Route String,DCNTR,ACNTR,TCNTRs,CoordReq,Play,NavEqp'
/** The bundle's file ends each row with the route's length, which is not kept. */
const HEADERS = [HEADER, `${HEADER},Length`]

export const NOT_CDR_FILE_MESSAGE =
  "That isn't the FAA's CDR file: its header is not the one expected."
export const noCdrsMessage = (center: string) =>
  `That CDR file has no routes departing ${center}. Nothing was changed.`

const NAV_EQUIPMENT: Record<string, number> = { '1': 1, '2': 2, '3': 3 }

/** The file's CDRs departing the center, which may be none. Refuses a file with another header. */
export function cdrsOf(text: string, center: string): CdrFile {
  const [header, ...rows] = readCsv(csvLines(text))
  if (!HEADERS.includes((header ?? []).join(','))) throw new NotThatFile(NOT_CDR_FILE_MESSAGE)

  const byCode = new Map<string, CdrRecord>()
  for (const fields of rows) {
    const [
      code = '',
      origin = '',
      destination = '',
      departureFix,
      routeString = '',
      departureCenter,
      arrivalCenter,
      traversedCenters,
      coordinationRequired,
      play,
      navEquipment = '',
    ] = fields
    if (departureCenter !== center || !code || !origin || !destination || !routeString) continue
    byCode.set(code.toUpperCase(), {
      code: code.toUpperCase(),
      origin: origin.toUpperCase(),
      destination: destination.toUpperCase(),
      departureFix: departureFix || null,
      routeString: routeString.toUpperCase(),
      departureCenter,
      arrivalCenter: arrivalCenter || null,
      traversedCenters: traversedCenters || null,
      coordinationRequired: coordinationRequired === 'Y',
      play: play || null,
      navEquipment: NAV_EQUIPMENT[navEquipment] ?? null,
    })
  }
  return { cdrs: [...byCode.values()], skipped: rows.length - byCode.size }
}

/** The CDR file sent on its own. Refuses one with no route departing the center. */
export function readCdrs(text: string, center: string): CdrFile {
  const file = cdrsOf(text, center)
  if (file.cdrs.length === 0) throw new NotThatFile(noCdrsMessage(center))
  return file
}
