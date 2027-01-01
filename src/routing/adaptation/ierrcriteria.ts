import type { Release } from './form'
import { owned } from './named-records'
import { NotThatFile, noRecordsMessage } from './not-that-file'
import { childOf, childrenOf, readRecords, textOf, type XmlElement, type XmlSource } from './xml'

/**
 * `IERRCriteria.xml`, read for navigation criteria (ict 0017): every `IERRCriteriaRec`, whatever
 * facility owns it, with the equipment of the `IERRGroups` record it names by id and facility. What
 * is wrong with one is listed as a fault.
 */

export type NavCriteriaRecord = {
  /** The center that owns it: an id is unique only within its facility. */
  facility: string
  /** As the file writes it. */
  eramId: string
  group: string
  /** The center that owns the group, which may not be the criteria's. */
  groupFacility: string
  equipmentAnyOf: string[]
  equipmentAllOf: string[]
  surveillanceAnyOf: string[]
  /** The group's `ICAOSurvList`, as the file writes it. */
  surveillanceList: string | null
  qualificationJoin: 'all' | 'any'
  qualifications: { navClass: string; phase: string; level: number; method: string }[]
  /** Each `AdvancedNavCapabilityEntry`, a code a flight plan files in `NAV/`, in file order. */
  advancedNavCapabilityList: string[]
}

export type IerrCriteriaFile = {
  release: Release
  /** In file order, each facility's id once: the schema lets a file repeat one, and the last wins. */
  criteria: NavCriteriaRecord[]
  /** How many records have no id or no facility, or are repeated by a later one. */
  skipped: number
  /** In file order; the upload is refused if there is one. */
  faults: string[]
}

export const undefinedGroupMessage = (criteria: string, group: string, facility: string) =>
  `Criteria ${criteria} names equipment group ${group} of ${facility}, which that IERRCriteria.xml doesn't define.`
export const unreadableQualificationMessage = (criteria: string) =>
  `Criteria ${criteria} has a navigation qualification the CMS can't read.`

const JOINS: Record<string, NavCriteriaRecord['qualificationJoin']> = { AND: 'all', OR: 'any' }

/** A group's letters, which the file writes as one string, one each. */
const letters = (element: XmlElement, name: string) => [...new Set(textOf(element, name) ?? '')]

const groupKey = (group: string, facility: string) => `${facility} ${group}`

/** Refuses, as `NotThatFile`, a file with no criteria in it. */
export async function readIerrCriteria(source: XmlSource): Promise<IerrCriteriaFile> {
  const records: { facility: string; eramId: string; element: XmlElement }[] = []
  const groups = new Map<string, XmlElement>()
  let skipped = 0

  const release = await readRecords(
    source,
    { root: 'IERRCriteria_Records', kind: 'an IERRCriteria file' },
    (element) => {
      const facility = textOf(element, 'OwningFacility')
      if (element.name === 'IERRGroups') {
        groups.set(groupKey(textOf(element, 'GroupID') ?? '', facility ?? ''), element)
      } else if (element.name === 'IERRCriteriaRec') {
        const eramId = textOf(element, 'IERRCriteriaID')
        if (facility && eramId) records.push({ facility, eramId, element })
        else skipped += 1
      }
    },
  )
  if (records.length === 0) throw new NotThatFile(noRecordsMessage('IERRCriteria.xml'))

  // The groups follow the criteria in the file, so the criteria are read once all are known.
  const criteria = new Map<string, NavCriteriaRecord>()
  const faults: string[] = []
  for (const { facility, eramId, element } of records) {
    const name = owned(facility, eramId)
    const groupId = textOf(element, 'GroupID') ?? ''
    const groupFacility = textOf(element, 'GroupFacility') ?? ''
    const group = groups.get(groupKey(groupId, groupFacility))
    if (!group) faults.push(undefinedGroupMessage(name, groupId, groupFacility))

    const qualification = childOf(element, 'NavQualification')
    const join = qualification ? JOINS[textOf(qualification, 'Conjunction') ?? ''] : 'all'
    const qualifications = (qualification?.children ?? [])
      .filter((child) => child.name === 'NavQualifyData')
      .map((data) => {
        const level = textOf(data, 'RouteNavLevel')
        return {
          navClass: textOf(data, 'RouteNavClass') ?? '',
          phase: textOf(data, 'RouteNavPhase') ?? '',
          // Nautical miles; the schema allows hundredths.
          level: level === null ? NaN : Number(level),
          method: textOf(data, 'RouteNavMethod') ?? '',
        }
      })
    if (!join || qualifications.some(({ level }) => !Number.isFinite(level))) {
      faults.push(unreadableQualificationMessage(name))
    }

    if (!group || !join) continue
    const surveillance = textOf(group, 'ICAOSurvList')
    const capabilities = childOf(element, 'AdvancedNavCapabilityList')
    if (criteria.has(name)) skipped += 1
    criteria.set(name, {
      facility,
      eramId,
      group: groupId,
      groupFacility,
      equipmentAnyOf: letters(group, 'ICAOCommNavList'),
      equipmentAllOf: letters(group, 'CorequisiteICAOCommNavList'),
      // The file separates nothing in this list, so it is one entry.
      surveillanceAnyOf: surveillance ? [surveillance] : [],
      surveillanceList: surveillance,
      qualificationJoin: join,
      qualifications,
      advancedNavCapabilityList: capabilities
        ? childrenOf(capabilities, 'AdvancedNavCapabilityEntry')
            .map(({ text }) => text.trim())
            .filter(Boolean)
        : [],
    })
  }

  return { release, criteria: [...criteria.values()], skipped, faults }
}
