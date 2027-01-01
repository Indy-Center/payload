import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import {
  adarFile,
  adrFile,
  criteriaFile,
  makeEditor,
  readV2,
  upload,
  type CriteriaInFile,
} from './v2-files'

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await makeEditor(payload)
})

const load = (files: Record<string, string>) => upload(payload, editor, files)
/** A route of ZID's that names these criteria, so that the read serves them. */
const naming = (...criteria: [facility: string, id: string][]) =>
  adarFile('ZID', { QDROUTE: { criteria } })

type Served = { facility: string; id: string; defined: boolean; [field: string]: unknown }
const read = async (): Promise<Served[]> => (await readV2(payload, 'nav-criteria')).criteria
/** Each criteria served, such as "ZYY QY-PLAIN"; one marked as not defined ends in "?". */
const names = async () =>
  (await read()).map(({ facility, id, defined }) => `${facility} ${id}${defined ? '' : '?'}`)

const undefinedCriteria = (facility: string, id: string) => ({
  facility,
  id,
  defined: false,
  group: null,
  icaoCommNavList: [],
  corequisiteIcaoCommNavList: [],
  icaoSurvList: null,
  navQualification: null,
  advancedNavCapabilityList: [],
})

/** One with something in every field. */
const full = (facility: string, id: string): CriteriaInFile => ({
  facility,
  id,
  group: { facility: 'ZYY', id: 'QYGROUP', comm: 'GW', corequisite: 'RD', surv: 'LB1' },
  qualification: {
    conjunction: 'AND',
    data: [
      ['GNSS', 'RNV', 'D', 1],
      ['DME_DME', 'RNP', 'E', 0.3],
    ],
  },
  capabilities: ['Z8', 'Y7'],
})

describe('GET /routing/v2/nav-criteria', () => {
  it('serves a criteria’s every field in the files’ terms, and the file’s release', async () => {
    expect(await readV2(payload, 'nav-criteria')).toEqual({
      release: { version: null, date: null },
      criteria: [],
    })

    await load({
      'IERRCriteria.xml': criteriaFile(
        [
          full('ZID', 'QD-Mixed Case 1'),
          {
            facility: 'ZID',
            id: 'QD-OR',
            qualification: { conjunction: 'OR', data: [['Unspecified', 'RNV', 'A', 2]] },
          },
          { facility: 'ZID', id: 'QD-PLAIN' },
        ],
        { version: 'q1q1', date: '01-15-2027' },
      ),
      'ADAR.xml': naming(['ZID', 'QD-Mixed Case 1'], ['ZID', 'QD-OR'], ['ZID', 'QD-PLAIN']),
    })

    const plain = {
      facility: 'ZID',
      id: 'QD-PLAIN',
      defined: true,
      group: { facility: 'ZID', id: 'QQGROUP' },
      icaoCommNavList: ['G'],
      corequisiteIcaoCommNavList: [],
      icaoSurvList: null,
      navQualification: null,
      advancedNavCapabilityList: [],
    }
    const { release, criteria } = await readV2(payload, 'nav-criteria')
    expect(release).toEqual({ version: 'q1q1', date: '2027-01-15' })
    expect(criteria).toHaveLength(3)
    expect(criteria).toEqual(
      expect.arrayContaining([
        {
          facility: 'ZID',
          id: 'QD-Mixed Case 1',
          defined: true,
          group: { facility: 'ZYY', id: 'QYGROUP' },
          icaoCommNavList: ['G', 'W'],
          corequisiteIcaoCommNavList: ['R', 'D'],
          icaoSurvList: 'LB1',
          navQualification: {
            conjunction: 'AND',
            data: [
              {
                routeNavMethod: 'GNSS',
                routeNavClass: 'RNV',
                routeNavPhase: 'D',
                routeNavLevel: 1,
              },
              {
                routeNavMethod: 'DME_DME',
                routeNavClass: 'RNP',
                routeNavPhase: 'E',
                routeNavLevel: 0.3,
              },
            ],
          },
          advancedNavCapabilityList: ['Z8', 'Y7'],
        },
        {
          ...plain,
          id: 'QD-OR',
          navQualification: {
            conjunction: 'OR',
            data: [
              {
                routeNavMethod: 'Unspecified',
                routeNavClass: 'RNV',
                routeNavPhase: 'A',
                routeNavLevel: 2,
              },
            ],
          },
        },
        plain,
      ]),
    )
  })

  it('serves the criteria a route or an ADR of any center names, and no other', async () => {
    await load({
      'IERRCriteria.xml': criteriaFile(
        ['QY-ROUTE', 'QY-DEPARTURE', 'QY-UNNAMED'].map((id) => ({ facility: 'ZYY', id })),
      ),
    })
    await load({ 'ADAR.xml': naming(['ZYY', 'QY-ROUTE']) })
    await load({
      'ADR.xml': adrFile('ZYY', { QYDEP: { criteria: [['ZYY', 'QY-DEPARTURE']] } }),
    })

    expect(await names()).toEqual(['ZYY QY-DEPARTURE', 'ZYY QY-ROUTE'])
  })

  it('serves two facilities’ criteria of one id, each with its own contents', async () => {
    await load({
      'IERRCriteria.xml': criteriaFile([
        { facility: 'ZYY', id: 'QQ-BOTH', capabilities: ['Y7'] },
        { facility: 'ZID', id: 'QQ-BOTH', capabilities: ['Z8'] },
      ]),
      'ADAR.xml': naming(['ZYY', 'QQ-BOTH'], ['ZID', 'QQ-BOTH']),
    })

    expect(await read()).toMatchObject([
      { facility: 'ZID', id: 'QQ-BOTH', advancedNavCapabilityList: ['Z8'] },
      { facility: 'ZYY', id: 'QQ-BOTH', advancedNavCapabilityList: ['Y7'] },
    ])
  })

  it('serves a criteria a route names and no file defines, with nothing in it', async () => {
    await load({ 'ADAR.xml': naming(['ZYY', 'QY-Nowhere']) })

    expect(await read()).toEqual([undefinedCriteria('ZYY', 'QY-Nowhere')])
  })

  it('serves nothing in a criteria the file has dropped and a route still names', async () => {
    await load({
      'IERRCriteria.xml': criteriaFile([full('ZID', 'QD-DROPPED')]),
      'ADAR.xml': naming(['ZID', 'QD-DROPPED']),
    })
    expect(await names()).toEqual(['ZID QD-DROPPED'])

    await load({ 'IERRCriteria.xml': criteriaFile([{ facility: 'ZID', id: 'QD-OTHER' }]) })

    expect(await read()).toEqual([undefinedCriteria('ZID', 'QD-DROPPED')])
  })

  it('serves a criteria only an open route names, and not one only an ended route does', async () => {
    const make = async (eramId: string, end: number) => {
      const hours = (from: number) => new Date(Date.now() + from * 3_600_000).toISOString()
      const named = await payload.create({
        collection: 'nav-criteria',
        data: { facility: 'ZYY', eramId },
      })
      const airport = await payload.create({
        collection: 'airports',
        data: { faa: eramId.slice(3) },
      })
      await payload.create({
        collection: 'adars',
        data: {
          artcc: 'ZYY',
          routeString: '..QQFIX.',
          departures: [airport.id],
          arrivals: [airport.id],
          event: { name: 'Example fly-in', start: hours(-5), end: hours(end) },
          navRequirements: [{ criteria: named.id }],
        } as never,
      })
    }
    await make('QY-AA1', 1)
    await make('QY-AA2', -1)

    expect(await names()).toEqual(['ZYY QY-AA1'])
  })

  it('serves what one stored before the newer fields has, until the file is uploaded again', async () => {
    const file = { 'IERRCriteria.xml': criteriaFile([full('ZID', 'QD-OLD')]) }
    await load({ ...file, 'ADAR.xml': naming(['ZID', 'QD-OLD']) })
    const current = await read()
    const { pool } = payload.db as unknown as PostgresAdapter
    await pool.query('update nav_criteria set group_facility = null, surveillance_list = null')
    await pool.query(`delete from nav_criteria_texts where path = 'advancedNavCapabilityList'`)

    expect(await read()).toEqual([
      { ...current[0], group: null, icaoSurvList: null, advancedNavCapabilityList: [] },
    ])

    await load(file)
    expect(await read()).toEqual(current)
  })
})
