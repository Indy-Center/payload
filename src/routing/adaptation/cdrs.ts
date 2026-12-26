import type { Cdr } from '@/payload-types'
import { CENTER } from './center'
import { csvLines, readCsv } from './csv'
import { NotThatFile } from './not-that-file'

/**
 * The FAA's `codedswap_db.csv`, read for the CDRs departing Indy Center (ict 0013, 0023): the rows
 * whose `DCNTR` is `ZID`. Other centers' rows and incomplete ones are skipped and counted, and of
 * two rows with one code the last wins. The file names no release.
 */

export type CdrRecord = Required<Omit<Cdr, 'id' | 'createdAt' | 'updatedAt'>>

export type CdrFile = {
  cdrs: CdrRecord[]
  /** How many of the file's rows are not kept. */
  skipped: number
}

const HEADER = 'RCode,Orig,Dest,DepFix,Route String,DCNTR,ACNTR,TCNTRs,CoordReq,Play,NavEqp'

export const NOT_CDR_FILE_MESSAGE =
  "That isn't the FAA's CDR file: its header is not the one expected."
export const NO_CDRS_MESSAGE = 'That CDR file has no routes departing ZID. Nothing was changed.'

const NAV_EQUIPMENT: Record<string, number> = { '1': 1, '2': 2, '3': 3 }

export function readCdrs(text: string): CdrFile {
  const lines = csvLines(text)
  if (lines[0] !== HEADER) throw new NotThatFile(NOT_CDR_FILE_MESSAGE)
  const rows = readCsv(lines.slice(1))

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
    if (departureCenter !== CENTER || !code || !origin || !destination || !routeString) continue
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
  if (byCode.size === 0) throw new NotThatFile(NO_CDRS_MESSAGE)
  return { cdrs: [...byCode.values()], skipped: rows.length - byCode.size }
}
