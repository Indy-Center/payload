import type { Release } from './form'
import { readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `ACCriteria.xml`, read for aircraft classes (routing decisions 0002, 0009). Every
 * `AircraftClassCriteria` is read; `keptClasses` says which an upload keeps: the national classes
 * (owned by `NAT`, with a list of aircraft types), and any facility's class the upload asks for,
 * if it is one list of aircraft types or one list of carriers.
 */

export type AircraftClassRecord = { code: string; types: string[]; carriers: string[] }

/** A class as the file defines it. */
export type DefinedClass = AircraftClassRecord & {
  /** Owned by `NAT` with a list of aircraft types: kept whoever asks, its types alone. */
  national: boolean
  /** One list of aircraft types or one of carriers, and no other filter. */
  oneList: boolean
}

export type AcCriteriaFile = {
  release: Release
  /** The file's classes by code, without `NATALL` and `NATNONE`. */
  defined: Map<string, DefinedClass>
  /** How many `AircraftClassCriteria` the file has. */
  total: number
}

/** Not classes a route can name: `NATALL` is any aircraft, `NATNONE` none (0002). */
const NOT_CLASSES = new Set(['NATALL', 'NATNONE'])

const TYPES = 'ACCAircraftTypeFilter'
const CARRIERS = 'ACCCarrierIdFilter'
const FILTER = /^ACC.*Filter$/

/** The upper-cased texts of every `item` in the record's filters of this name, each once. */
const listed = (record: XmlElement, filter: string, item: string) => [
  ...new Set(
    record.children
      .filter((child) => child.name === filter)
      .flatMap((child) => child.children)
      .filter((child) => child.name === item)
      .map((child) => child.text.trim().toUpperCase())
      .filter(Boolean),
  ),
]

export async function readAcCriteria(source: XmlSource): Promise<AcCriteriaFile> {
  const defined = new Map<string, DefinedClass>()
  let total = 0

  const release = await readRecords(
    source,
    { root: 'ACCriteria_Records', kind: 'an ACCriteria file' },
    (record) => {
      if (record.name !== 'AircraftClassCriteria') return
      total += 1
      const code = textOf(record, 'AircraftClassCriteriaID')?.toUpperCase()
      if (!code || NOT_CLASSES.has(code)) return
      const types = listed(record, TYPES, 'AircraftType')
      const carriers = listed(record, CARRIERS, 'CarrierId')
      const filters = record.children.filter((child) => FILTER.test(child.name))
      defined.set(code, {
        code,
        types,
        carriers,
        national:
          textOf(record, 'OwningFacility') === 'NAT' &&
          filters.some((filter) => filter.name === TYPES),
        oneList: filters.length === 1 && types.length + carriers.length > 0,
      })
    },
  )

  return { release, defined, total }
}

export type KeptClasses = {
  classes: AircraftClassRecord[]
  /** How many of the file's classes are not kept. */
  skipped: number
}

/**
 * The classes an upload keeps (0009): every national class, with its types and no carriers, and
 * each class in `wanted` (a class an ADAR record of the upload names, or one the CMS already has)
 * that is one list. The rest are skipped.
 */
export function keptClasses(file: AcCriteriaFile, wanted: ReadonlySet<string>): KeptClasses {
  const classes: AircraftClassRecord[] = []
  for (const { code, types, carriers, national, oneList } of file.defined.values()) {
    if (national) classes.push({ code, types, carriers: [] })
    else if (wanted.has(code) && oneList) classes.push({ code, types, carriers })
  }
  return { classes, skipped: file.total - classes.length }
}
