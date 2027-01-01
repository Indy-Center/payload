import type { Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'
import { adarFile, adrFile, classFile, criteriaFile, makeEditor, readV2, upload } from './v2-files'

/** The v1 reads beside the v2 ones, over records with something in every field only v2 serves. */

/** The names v2 has and no v1 body does. */
const V2_NAMES = [
  'releases',
  'artcc',
  'clearanceSupportAlphas',
  'classCriteria',
  'isExcluded',
  'ierrCriteria',
  'routePriority',
  'departureContentCriteria',
  'destinationContentCriteria',
  'classes',
  'facility',
  'defined',
  'aircraftTypes',
  'carrierIds',
  'engineTypes',
  'performance',
  'group',
  'icaoCommNavList',
  'corequisiteIcaoCommNavList',
  'icaoSurvList',
  'navQualification',
  'conjunction',
  'data',
  'routeNavMethod',
  'routeNavClass',
  'routeNavPhase',
  'routeNavLevel',
  'advancedNavCapabilityList',
]
/** What the store calls the fields that only v2 serves, where its name differs. */
const STORED_NAMES = [
  'excludedAircraftClasses',
  'groupFacility',
  'surveillanceList',
  'method',
  'eramId',
]
const READS = ['adars', 'adrs', 'aircraft-classes', 'nav-criteria']

/** Every field name in a body, at any depth. */
const namesIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(namesIn)
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, held]) => [name, ...namesIn(held)])
}

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
  await resetDatabase(payload)
  const editor = await makeEditor(payload)
  const criteria: [string, string, number][] = [['ZID', 'QD-FULL', 1]]
  const classes: [string, string][] = [['ZID', 'QDTYPES']]
  await upload(payload, editor, {
    'ACCriteria.xml': classFile([
      { facility: 'ZID', id: 'QDTYPES', types: ['B738'] },
      {
        facility: 'NAT',
        id: 'NATQFULL',
        types: ['E170'],
        carriers: ['QQA'],
        engines: ['J'],
        performance: { ClimbDescentIndicator: 'CLIMB', ReferenceAltitude: 150 },
      },
    ]),
    'IERRCriteria.xml': criteriaFile([
      {
        facility: 'ZID',
        id: 'QD-FULL',
        group: { facility: 'ZYY', id: 'QYGROUP', comm: 'G', corequisite: 'R', surv: 'LB1' },
        qualification: { conjunction: 'OR', data: [['GNSS', 'RNV', 'D', 1]] },
        capabilities: ['Z8'],
      },
    ]),
    'ADAR.xml': adarFile('ZID', {
      QDROUTE: {
        clearance: 'QQ INVENTED TEXT',
        limit: 90,
        classes,
        criteria,
        departureContent: ['..QQAAA..'],
        destinationContent: ['..QQBBB..'],
      },
    }),
    'ADR.xml': adrFile('ZID', {
      QDDEP: { classes, criteria, lines: [{ id: 'QDLINE', classes }] },
    }),
  })
})

describe('the v1 reads of records that have what only v2 serves', () => {
  it('have none of its field names, nor the store’s for them', async () => {
    const v2 = await Promise.all(READS.map((name) => readV2(payload, name)))
    // Each is a name v2 really serves.
    expect(namesIn(v2)).toEqual(expect.arrayContaining(V2_NAMES))

    for (const name of READS) {
      const { status, body } = await readRouting(payload, `/routing/v1/${name}`)
      expect(status).toBe(200)
      const served = namesIn(body)
      // A record is in it, by a name only a record has: an empty body would have none of them either.
      expect(served).toContain(
        {
          adars: 'id',
          adrs: 'id',
          'aircraft-classes': 'code',
          'nav-criteria': 'equipmentAnyOf',
        }[name],
      )
      expect(
        served.filter((each) => [...V2_NAMES, ...STORED_NAMES].includes(each)),
        name,
      ).toEqual([])
    }
  })

  it('have no silent route string, limit or clearance text on a route, as an ADR there has', async () => {
    const { adars } = (await readRouting(payload, '/routing/v1/adars')).body
    expect(Object.keys(adars[0]).sort()).toEqual([
      'aircraftClasses',
      'arrivals',
      'departures',
      'event',
      'id',
      'lowerAltitude',
      'navRequirements',
      'order',
      'routeString',
      'source',
      'upperAltitude',
    ])
  })
})
