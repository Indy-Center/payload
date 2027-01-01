import { numberOf } from './adar'
import type { Release } from './form'
import { NotThatFile, noRecordsMessage } from './not-that-file'
import { childOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `ACCriteria.xml`, read for aircraft classes: every `AircraftClassCriteria`, whatever facility owns
 * it, with each of its filters as the file writes it. What a class means for a flight is for the
 * reader to work out.
 */

/** A class as the file defines it. A filter it doesn't have is an empty list, or nulls. */
export type AircraftClassRecord = {
  /** `NAT`, or the center that owns the class. */
  facility: string
  code: string
  types: string[]
  carriers: string[]
  engineTypes: EngineType[]
  performance: {
    climbDescentIndicator: 'CLIMB' | 'DESCENT' | null
    /** Hundreds of feet, as the file writes it. */
    referenceAltitude: number | null
    /** Feet per minute. */
    minAltitudeRate: number | null
    maxAltitudeRate: number | null
    /** Knots, true. */
    minSpeedTas: number | null
    maxSpeedTas: number | null
  }
}

type EngineType = 'P' | 'T' | 'J'

export type AcCriteriaFile = {
  release: Release
  /** In file order. */
  classes: AircraftClassRecord[]
  /** How many of the file's records are not classes: `NATALL`, `NATNONE`, or one with no id. */
  skipped: number
}

/** Not classes a route can name: `NATALL` is any aircraft, `NATNONE` none (0002). */
const NOT_CLASSES = new Set(['NATALL', 'NATNONE'])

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

function performanceOf(record: XmlElement): AircraftClassRecord['performance'] {
  const filter = childOf(record, 'ACCPerformanceFilter')
  const limits = filter && childOf(filter, 'PerfFilterOptional')
  const limit = (name: string) => (limits ? numberOf(textOf(limits, name)) : null)
  return {
    // A value the schema doesn't have is refused by the field when it is written.
    climbDescentIndicator: (filter ? textOf(filter, 'ClimbDescentIndicator') : null) as
      'CLIMB' | 'DESCENT' | null,
    referenceAltitude: filter ? numberOf(textOf(filter, 'ReferenceAltitude')) : null,
    minAltitudeRate: limit('MinAltitudeRate'),
    maxAltitudeRate: limit('MaxAltitudeRate'),
    minSpeedTas: limit('MinSpeedTAS'),
    maxSpeedTas: limit('MaxSpeedTAS'),
  }
}

/** Refuses, as `NotThatFile`, a file with no class in it. */
export async function readAcCriteria(source: XmlSource): Promise<AcCriteriaFile> {
  const classes: AircraftClassRecord[] = []
  let skipped = 0

  const release = await readRecords(
    source,
    { root: 'ACCriteria_Records', kind: 'an ACCriteria file' },
    (record) => {
      if (record.name !== 'AircraftClassCriteria') return
      const facility = textOf(record, 'OwningFacility')
      const code = textOf(record, 'AircraftClassCriteriaID')?.toUpperCase()
      if (!facility || !code || NOT_CLASSES.has(code)) {
        skipped += 1
        return
      }
      classes.push({
        facility,
        code,
        types: listed(record, 'ACCAircraftTypeFilter', 'AircraftType'),
        carriers: listed(record, 'ACCCarrierIdFilter', 'CarrierId'),
        engineTypes: listed(record, 'ACCEngineTypeFilter', 'EngineType') as EngineType[],
        performance: performanceOf(record),
      })
    },
  )

  if (classes.length === 0) throw new NotThatFile(noRecordsMessage('ACCriteria.xml'))
  return { release, classes, skipped }
}

/** Whether a class is one list of aircraft types or one of carriers, with no other filter. */
export const isOneList = ({ types, carriers, engineTypes, performance }: AircraftClassRecord) =>
  types.length > 0 !== carriers.length > 0 &&
  engineTypes.length === 0 &&
  Object.values(performance).every((value) => value === null)
