import { parseCoordinate } from './airport'
import { fixKey } from './airway'
import { nothingForZidMessage } from './dp'
import type { Release } from './form'
import { NotThatFile, readRecords, textOf, type XmlSource } from './xml'

/**
 * `Fix.xml`, read for the fixes of Indy Center's area (ict 0020, 0023): every one ERAM marks
 * `InAOI`, and every one an ADR or a kept departure procedure names, wherever it is. The file is
 * national, 61 MB with 90,000 records, so only those that may be kept are held as it is read. The
 * rest are skipped and counted, one with no `FixId` or `IcaoCode` among them, and of two with one
 * name and region the last wins. An `ExcludedFixRecord` is not a fix and isn't counted.
 */

export type FixRecord = {
  fixId: string
  region: string
  /** `FixType`, as given. */
  kind: string | null
  name: string | null
  /** Decimal degrees; null where the file's value can't be read, which is a fault. */
  latitude: number | null
  longitude: number | null
  /** `InAOI`. */
  inArea: boolean
}

export type FixFile = {
  release: Release
  fixes: FixRecord[]
  /** How many of the file's records are not kept. */
  skipped: number
  /** Every kept fix that can't be stored, a message each; the upload is refused if there is one. */
  faults: string[]
}

/**
 * `named` is what ADRs and procedures call the fixes they name: a fix's id, or its name where the
 * two differ. They give no region that is matched, so where fixes share an id those in the area are
 * kept, or all of them where none is.
 */
export async function readFixes(source: XmlSource, named: ReadonlySet<string>): Promise<FixFile> {
  const byKey = new Map<string, FixRecord>()
  let total = 0
  const release = await readRecords(
    source,
    { root: 'Fix_Records', kind: 'a Fix file' },
    (record) => {
      if (record.name !== 'FixRecord') return
      total += 1
      const fixId = textOf(record, 'FixId')
      const region = textOf(record, 'IcaoCode')
      if (!fixId || !region) return
      const key = fixKey({ fixId, region })
      const inArea = textOf(record, 'InAOI')?.toLowerCase() === 'true'
      const name = textOf(record, 'FixName')
      if (!inArea && !named.has(fixId) && !(name && named.has(name))) {
        byKey.delete(key)
        return
      }
      byKey.set(key, {
        fixId,
        region,
        kind: textOf(record, 'FixType'),
        name,
        latitude: parseCoordinate(textOf(record, 'Latitude'), 'latitude'),
        longitude: parseCoordinate(textOf(record, 'Longitude'), 'longitude'),
        inArea,
      })
    },
  )

  const held = [...byKey.values()]
  const inAreaIds = new Set(held.flatMap(({ fixId, inArea }) => (inArea ? [fixId] : [])))
  const fixes = held.filter(({ fixId, inArea }) => inArea || !inAreaIds.has(fixId))
  if (fixes.length === 0) throw new NotThatFile(nothingForZidMessage('Fix.xml'))

  const unreadable = fixes.filter(
    ({ latitude, longitude }) => latitude === null || longitude === null,
  )
  const faults = [...new Set(unreadable.map(({ fixId }) => fixId))].map(
    (fixId) => `Fix ${fixId} has a position the CMS can't read.`,
  )
  return { release, fixes, skipped: total - fixes.length, faults }
}
