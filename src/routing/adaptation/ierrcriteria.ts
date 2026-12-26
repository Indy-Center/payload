import { CENTRE } from './centre'
import type { Release } from './form'
import { childOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `IERRCriteria.xml`, read for navigation criteria (ict 0017): each `IERRCriteriaRec` owned by
 * `ZID`, with the equipment of the `IERRGroups` record it names by id and facility. Other
 * facilities' criteria are skipped and counted. What is wrong with a kept one is listed as a fault.
 */

export type NavCriteriaRecord = {
  eramId: string
  group: string
  equipmentAnyOf: string[]
  equipmentAllOf: string[]
  surveillanceAnyOf: string[]
  qualificationJoin: 'all' | 'any'
  qualifications: { navClass: string; phase: string; level: number; method: string }[]
}

export type IerrCriteriaFile = {
  release: Release
  criteria: NavCriteriaRecord[]
  /** How many criteria belong to other facilities. */
  skipped: number
  /** In file order; the upload is refused if there is one. */
  faults: string[]
}

export const NO_CRITERIA_MESSAGE =
  'That IERRCriteria.xml has no criteria owned by ZID. Nothing was changed.'
export const undefinedGroupMessage = (id: string, group: string, facility: string) =>
  `Criteria ${id} names equipment group ${group} of ${facility}, which that IERRCriteria.xml doesn't define.`
export const unreadableQualificationMessage = (id: string) =>
  `Criteria ${id} has a navigation qualification the CMS can't read.`

const JOINS: Record<string, NavCriteriaRecord['qualificationJoin']> = { AND: 'all', OR: 'any' }

/** A group's letters, which the file writes as one string, one each. */
const letters = (element: XmlElement, name: string) => [...new Set(textOf(element, name) ?? '')]

const groupKey = (group: string, facility: string) => `${facility} ${group}`

export async function readIerrCriteria(source: XmlSource): Promise<IerrCriteriaFile> {
  const kept: XmlElement[] = []
  const groups = new Map<string, XmlElement>()
  let skipped = 0

  const release = await readRecords(
    source,
    { root: 'IERRCriteria_Records', kind: 'an IERRCriteria file' },
    (record) => {
      if (record.name === 'IERRGroups') {
        const key = groupKey(
          textOf(record, 'GroupID') ?? '',
          textOf(record, 'OwningFacility') ?? '',
        )
        groups.set(key, record)
      } else if (record.name === 'IERRCriteriaRec') {
        if (textOf(record, 'OwningFacility') === CENTRE) kept.push(record)
        else skipped += 1
      }
    },
  )

  // The groups follow the criteria in the file, so the criteria are read once all are known.
  const criteria: NavCriteriaRecord[] = []
  const faults: string[] = []
  if (kept.length === 0) faults.push(NO_CRITERIA_MESSAGE)

  for (const record of kept) {
    const eramId = (textOf(record, 'IERRCriteriaID') ?? '').toUpperCase()
    const groupId = textOf(record, 'GroupID') ?? ''
    const facility = textOf(record, 'GroupFacility') ?? ''
    const group = groups.get(groupKey(groupId, facility))
    if (!group) faults.push(undefinedGroupMessage(eramId, groupId, facility))

    const qualification = childOf(record, 'NavQualification')
    const join = qualification ? JOINS[textOf(qualification, 'Conjunction') ?? ''] : 'all'
    const qualifications = (qualification?.children ?? [])
      .filter((child) => child.name === 'NavQualifyData')
      .map((data) => {
        const level = textOf(data, 'RouteNavLevel')
        return {
          navClass: textOf(data, 'RouteNavClass') ?? '',
          phase: textOf(data, 'RouteNavPhase') ?? '',
          level: level === null ? NaN : Number(level),
          method: textOf(data, 'RouteNavMethod') ?? '',
        }
      })
    if (!join || qualifications.some(({ level }) => !Number.isInteger(level))) {
      faults.push(unreadableQualificationMessage(eramId))
    }

    if (!group || !join) continue
    const surveillance = textOf(group, 'ICAOSurvList')
    criteria.push({
      eramId,
      group: groupId,
      equipmentAnyOf: letters(group, 'ICAOCommNavList'),
      equipmentAllOf: letters(group, 'CorequisiteICAOCommNavList'),
      // The file separates nothing in this list, so it is one entry.
      surveillanceAnyOf: surveillance ? [surveillance] : [],
      qualificationJoin: join,
      qualifications,
    })
  }

  return { release, criteria, skipped, faults }
}
