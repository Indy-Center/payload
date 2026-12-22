import type { Release } from './form'
import { childOf, readRecords, textOf, type XmlSource } from './xml'

/**
 * `ACCriteria.xml`, read for the national aircraft classes (routing decision 0002): each
 * `AircraftClassCriteria` owned by `NAT` with a list of aircraft types. Other facilities' classes,
 * `NATALL` and `NATNONE`, and classes that filter only by carrier or engine are skipped.
 */

export type AircraftClassRecord = { code: string; types: string[] }

export type AcCriteriaFile = {
  release: Release
  classes: AircraftClassRecord[]
  /** How many of the file's classes are not kept. */
  skipped: number
}

/** Not classes a route can name: `NATALL` is any aircraft, `NATNONE` none (0002). */
const NOT_CLASSES = new Set(['NATALL', 'NATNONE'])

export async function readAcCriteria(source: XmlSource): Promise<AcCriteriaFile> {
  const classes = new Map<string, string[]>()
  let skipped = 0

  const release = await readRecords(
    source,
    { root: 'ACCriteria_Records', kind: 'an ACCriteria file' },
    (record) => {
      if (record.name !== 'AircraftClassCriteria') return
      const code = textOf(record, 'AircraftClassCriteriaID')?.toUpperCase()
      const filter = childOf(record, 'ACCAircraftTypeFilter')
      if (!code || textOf(record, 'OwningFacility') !== 'NAT' || NOT_CLASSES.has(code) || !filter) {
        skipped += 1
        return
      }
      const types = filter.children
        .filter((child) => child.name === 'AircraftType')
        .map((child) => child.text.trim().toUpperCase())
        .filter(Boolean)
      classes.set(code, [...new Set(types)])
    },
  )

  return {
    release,
    classes: [...classes].map(([code, types]) => ({ code, types })),
    skipped,
  }
}
