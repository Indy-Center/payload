import { ValidationError } from 'payload'
import { numberOf } from './adar'
import { nothingForZidMessage, routeFixesOf, type RouteFix } from './dp'
import type { Release } from './form'
import { readRecords, textOf, type XmlSource } from './xml'

/**
 * `Airway.xml`, read whole: which airways are kept depends on the fixes that are (ict 0020, 0023),
 * so `airwaysToKeep` judges them once those are known. One with no `RouteId` is only counted, and
 * of two with one id the last wins.
 */

export type AirwayRecord = {
  airwayId: string
  lowerAltitude: number | null
  upperAltitude: number | null
  /** Every fix of the airway, kept or not, so a route can be followed through it. */
  fixes: RouteFix[]
}

export type AirwayFile = {
  release: Release
  airways: AirwayRecord[]
  /** How many records the file has. */
  total: number
}

const NO_FIXES_MESSAGE =
  'Upload Fix.xml before or with Airway.xml: which airways to keep depends on the fixes.'

/** A fix's name and region as one key: fixes in different regions share names. */
export const fixKey = ({
  fixId,
  region,
}: {
  fixId?: string | null
  region?: string | null
}): string => `${fixId ?? ''} ${region ?? ''}`

export async function readAirways(source: XmlSource): Promise<AirwayFile> {
  const byId = new Map<string, AirwayRecord>()
  let total = 0
  const release = await readRecords(
    source,
    { root: 'Airway_Records', kind: 'an Airway file' },
    (record) => {
      if (record.name !== 'AIRWAY_RECORD') return
      total += 1
      const airwayId = textOf(record, 'RouteId')
      if (!airwayId) return
      byId.set(airwayId, {
        airwayId,
        lowerAltitude: numberOf(textOf(record, 'LowerAltLimit')),
        upperAltitude: numberOf(textOf(record, 'UpperAltLimit')),
        fixes: routeFixesOf(record, 'AIRWAY_FIX_RECORD'),
      })
    },
  )
  return { release, airways: [...byId.values()], total }
}

/**
 * The airways with at least one of the kept fixes (`fixKey`s), and how many records are not kept.
 * Refuses the file where there are no fixes to judge by, or no airway to keep.
 */
export function airwaysToKeep(
  file: AirwayFile,
  keptFixes: ReadonlySet<string>,
): { airways: AirwayRecord[]; skipped: number } {
  const refuse = (message: string) =>
    new ValidationError({ errors: [{ path: 'Airway.xml', message }] })
  if (keptFixes.size === 0) throw refuse(NO_FIXES_MESSAGE)
  const airways = file.airways.filter(({ fixes }) =>
    fixes.some((fix) => keptFixes.has(fixKey(fix))),
  )
  if (airways.length === 0) throw refuse(nothingForZidMessage('Airway.xml'))
  return { airways, skipped: file.total - airways.length }
}
