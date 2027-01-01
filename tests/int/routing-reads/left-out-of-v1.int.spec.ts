import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import type { AdaptationReport } from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

/**
 * The records an upload stores that the v1 reads leave out, because their shape can't carry them,
 * and the upload report's count of them. Every id is invented, but for the aircraft types and the
 * criteria ids v1 has always known by name.
 */

let payload: Payload
let editor: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID'],
    },
  })
})

type Files = Record<string, string>

async function send(path: string, files: Files) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(files)) {
    formData.append(name, new File([text], name, { type: 'text/xml' }))
  }
  const answer = await callEndpoint(payload, path, {
    method: 'post',
    token: null,
    user: editor,
    formData,
  })
  expect(answer.body.errors).toBeUndefined()
  return (answer.body as AdaptationReport).files
}
const check = (files: Files) => send('/routing/adaptation-upload/check', files)
const upload = (files: Files) => send('/routing/adaptation-upload', files)

const read = async (name: string) => (await readRouting(payload, `/routing/v1/${name}`)).body
const idsOf = (records: { id: string }[]) => records.map(({ id }) => id).sort()

const TYPES = '<ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>'
const CARRIERS = '<ACCCarrierIdFilter><CarrierId>QQA</CarrierId></ACCCarrierIdFilter>'
const ENGINES = '<ACCEngineTypeFilter><EngineType>J</EngineType></ACCEngineTypeFilter>'
const CLIMB =
  '<ACCPerformanceFilter><ClimbDescentIndicator>CLIMB</ClimbDescentIndicator></ACCPerformanceFilter>'

const classFile = (...classes: [facility: string, code: string, filters: string][]) =>
  `<ACCriteria_Records>${classes
    .map(
      ([facility, code, filters]) => `<AircraftClassCriteria>
        <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
        <OwningFacility>${facility}</OwningFacility>${filters}
      </AircraftClassCriteria>`,
    )
    .join('')}</ACCriteria_Records>`

const criteriaFile = (...criteria: [facility: string, id: string][]) =>
  `<IERRCriteria_Records>${criteria
    .map(
      ([facility, id]) => `<IERRCriteriaRec>
        <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>${facility}</OwningFacility>
        <GroupID>Q1</GroupID><GroupFacility>ZID</GroupFacility>
      </IERRCriteriaRec>`,
    )
    .join('')}
    <IERRGroups><GroupID>Q1</GroupID><OwningFacility>ZID</OwningFacility></IERRGroups>
  </IERRCriteria_Records>`

const NATIONAL: Files = {
  'ACCriteria.xml': classFile(
    ['NAT', 'NATQQ', TYPES],
    ['NAT', 'NATQBOTH', TYPES + CARRIERS],
    ['ZYY', 'QYPLAIN', TYPES],
    ['ZYY', 'QYLINES', CARRIERS],
    ['ZYY', 'QYLEFTONLY', TYPES],
    ['ZYY', 'QYENGINE', TYPES + ENGINES],
    ['ZYY', 'QYCLIMB', CLIMB],
    ['ZYY', 'QYBOTH', TYPES + CARRIERS],
    ['ZYY', 'QYEMPTY', ''],
  ),
  'IERRCriteria.xml': criteriaFile(
    ['ZID', 'RNAV-DEPARTURE'],
    ['ZID', 'QD-OWN'],
    ['ZYY', 'RNAV-DEPARTURE'],
    ['ZYY', 'QY-OTHER'],
  ),
}

type ClassRef = [facility: string, code: string, excluded?: boolean]
type Names = {
  silent?: boolean
  classes?: ClassRef[]
  criteria?: [facility: string, id: string][]
  /** An ADR's crossing lines: the classes each names, by the line's id. */
  lines?: Record<string, ClassRef[]>
}

const classList = (element: string, classes: ClassRef[] = []) =>
  classes
    .map(
      ([facility, code, excluded = false]) => `<${element}>
        <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
        <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
        <IsExcluded>${excluded}</IsExcluded>
      </${element}>`,
    )
    .join('')
const point = (latitude: string) =>
  `<ADRLineCoordinates><Latitude>${latitude}</Latitude><Longitude>020000000W</Longitude></ADRLineCoordinates>`
const line = ([id, classes]: [string, ClassRef[]]) => `<ADRCrossingLine>
  <CrossingLineID>${id}</CrossingLineID>
  <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude>
  <CrossingLineApplicability><ApplicabilityType>Direct_Route</ApplicabilityType></CrossingLineApplicability>
  <TransitionLineDistance>50</TransitionLineDistance>
  ${point('10000000N')}${point('11000000N')}
  ${classList('ADRLineACCCriteriaList', classes)}
</ADRCrossingLine>`

/** What ADAR.xml and ADR.xml both hold, under each one's own element names. */
const record = (
  kind: 'ADAR' | 'ADR',
  id: string,
  { silent, classes, criteria = [], lines = {} }: Names,
) => {
  const alphas = silent ? 'SilentRouteString' : 'RouteString'
  return `<${kind}Record>
    <${kind}_ID>${id}</${kind}_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>
    <${kind}AutoRouteAlphas><${alphas}>..QQFIX.</${alphas}></${kind}AutoRouteAlphas>
    ${classList(`${kind}ACClassCriteriaList`, classes)}
    ${criteria
      .map(
        ([facility, criteriaId]) => `<${kind}IERRCriteria>
          <IERRCriteriaID>${criteriaId}</IERRCriteriaID><IERRFacility>${facility}</IERRFacility>
        </${kind}IERRCriteria>`,
      )
      .join('')}
    ${
      kind === 'ADAR'
        ? `<ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
           <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>`
        : `<ADRTransitionFix><FixName>QQFIX</FixName><TFixType>Append</TFixType></ADRTransitionFix>
           <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>`
    }
    ${Object.entries(lines).map(line).join('')}
  </${kind}Record>`
}
const recordsFile = (kind: 'ADAR' | 'ADR', records: Record<string, Names>) =>
  `<${kind}_Records><!-- Local SITE ID : ZID -->${Object.entries(records)
    .map(([id, names]) => record(kind, id, names))
    .join('')}</${kind}_Records>`

/** Records v1 serves, each close to one it leaves out. */
const SERVED: Record<string, Names> = {
  'IN-PLAIN': { classes: [['ZYY', 'QYPLAIN']], criteria: [['ZID', 'RNAV-DEPARTURE']] },
  'IN-LINES': { classes: [['ZYY', 'QYLINES']], criteria: [['ZID', 'QD-OWN']] },
  'IN-NATIONAL': { classes: [['NAT', 'NATQBOTH']] },
  // One of the three ids v1 has always taken from any center's record.
  'IN-KNOWN-ID': { criteria: [['ZYY', 'RNAV-DEPARTURE']] },
}
const LEFT_OUT: Record<string, Names> = {
  'OUT-EXCLUDES': {
    classes: [
      ['ZYY', 'QYLEFTONLY'],
      ['ZYY', 'QYPLAIN', true],
    ],
  },
  'OUT-CLASS': { classes: [['ZYY', 'QYNOWHERE']] },
  'OUT-ENGINE': {
    classes: [
      ['ZYY', 'QYPLAIN'],
      ['ZYY', 'QYENGINE'],
    ],
  },
  'OUT-CLIMB': { classes: [['ZYY', 'QYCLIMB']] },
  'OUT-BOTH': { classes: [['ZYY', 'QYBOTH']] },
  'OUT-EMPTY': { classes: [['ZYY', 'QYEMPTY']] },
  'OUT-CRITERIA': {
    criteria: [
      ['ZID', 'RNAV-DEPARTURE'],
      ['ZID', 'QD-NOWHERE'],
    ],
  },
  'OUT-OTHER': { criteria: [['ZYY', 'QY-OTHER']] },
}
const REASONS = [
  { reason: 'An excluded aircraft class', count: 1 },
  { reason: 'An aircraft class no uploaded file defines', count: 1 },
  { reason: 'An aircraft class with an engine or performance filter', count: 2 },
  { reason: 'An aircraft class with both types and carriers, or with neither', count: 2 },
  { reason: 'A navigation criteria no uploaded file defines', count: 1 },
  { reason: "Another center's navigation criteria", count: 1 },
]

describe('what the v1 reads leave out', () => {
  it('leaves out a route its shape can’t carry, and the report counts each, and why', async () => {
    const files = {
      ...NATIONAL,
      'ADAR.xml': recordsFile('ADAR', { ...SERVED, 'OUT-SILENT': { silent: true }, ...LEFT_OUT }),
    }
    const leftOut = [{ reason: 'Silent', count: 1 }, ...REASONS]

    // The check, which has written none of the classes and criteria, counts the same.
    expect((await check(files)).adar!.leftOut).toEqual(leftOut)
    expect((await upload(files)).adar!.leftOut).toEqual(leftOut)
    // With the national files stored before, and not sent.
    expect((await upload({ 'ADAR.xml': files['ADAR.xml'] })).adar!.leftOut).toEqual(leftOut)

    const stored = await payload.count({ collection: 'adars' })
    expect(stored.totalDocs).toBe(13)
    expect(idsOf((await read('adars')).adars)).toEqual(Object.keys(SERVED).sort())
  })

  it('leaves out an ADR the same way, but not a silent one', async () => {
    const files = {
      ...NATIONAL,
      'ADR.xml': recordsFile('ADR', { ...SERVED, 'IN-SILENT': { silent: true }, ...LEFT_OUT }),
    }

    expect((await check(files)).adr!.leftOut).toEqual(REASONS)
    expect((await upload(files)).adr!.leftOut).toEqual(REASONS)

    expect((await payload.count({ collection: 'adrs' })).totalDocs).toBe(13)
    expect(idsOf((await read('adrs')).adrs)).toEqual([...Object.keys(SERVED), 'IN-SILENT'].sort())
  })

  it('leaves out a crossing line that excludes a class, and serves the rest of its ADR', async () => {
    const files = {
      ...NATIONAL,
      'ADR.xml': recordsFile('ADR', {
        'IN-LINED': {
          lines: {
            'LINE-IN': [['ZYY', 'QYPLAIN']],
            'LINE-OUT': [
              ['ZYY', 'QYPLAIN'],
              ['ZYY', 'QYLINES', true],
            ],
            // v1 has always served a line's codes as written, whatever they name.
            'LINE-UNDEFINED': [['ZYY', 'QYNOWHERE']],
          },
        },
        // Left out whole, so its line isn't counted again.
        'OUT-LINED': {
          classes: [['ZYY', 'QYPLAIN', true]],
          lines: { 'LINE-GONE': [['ZYY', 'QYLINES', true]] },
        },
      }),
    }
    const leftOut = [
      { reason: 'An excluded aircraft class', count: 1 },
      { reason: 'A crossing line with an excluded aircraft class (the line alone)', count: 1 },
    ]

    expect((await check(files)).adr!.leftOut).toEqual(leftOut)
    expect((await upload(files)).adr!.leftOut).toEqual(leftOut)

    const { adrs } = await read('adrs')
    expect(idsOf(adrs)).toEqual(['IN-LINED'])
    expect(
      adrs[0].crossingLines.map((each: { id: string; aircraftClasses: string[] }) => [
        each.id,
        each.aircraftClasses,
      ]),
    ).toEqual([
      ['LINE-IN', ['QYPLAIN']],
      ['LINE-UNDEFINED', ['QYNOWHERE']],
    ])
  })

  it('serves no class that only a record it leaves out names', async () => {
    await upload({
      ...NATIONAL,
      'ADAR.xml': recordsFile('ADAR', {
        ...LEFT_OUT,
        'OUT-SILENT': { silent: true, classes: [['ZYY', 'QYLEFTONLY']] },
      }),
      'ADR.xml': recordsFile('ADR', { ...SERVED, ...LEFT_OUT }),
    })

    expect(await read('aircraft-classes')).toEqual([
      // A national class has always been served with its types alone.
      { code: 'NATQBOTH', label: '', types: ['B738'], carriers: [] },
      { code: 'NATQQ', label: '', types: ['B738'], carriers: [] },
      { code: 'QYLINES', label: '', types: [], carriers: ['QQA'] },
      { code: 'QYPLAIN', label: '', types: ['B738'], carriers: [] },
    ])
  })

  it('counts the classes of ACCriteria.xml its shape can’t carry', async () => {
    const leftOut = [
      { reason: 'An aircraft class with an engine or performance filter', count: 2 },
      { reason: 'An aircraft class with both types and carriers, or with neither', count: 2 },
    ]

    expect((await check(NATIONAL)).accriteria!.leftOut).toEqual(leftOut)
    expect((await upload(NATIONAL)).accriteria!.leftOut).toEqual(leftOut)
  })

  it('serves a route again once a file defines what it names', async () => {
    const adar = {
      'ADAR.xml': recordsFile('ADAR', { 'LATER-ON': { classes: [['ZYY', 'QYPLAIN']] } }),
    }
    await upload(adar)
    expect((await read('adars')).adars).toEqual([])

    await upload(NATIONAL)

    expect(idsOf((await read('adars')).adars)).toEqual(['LATER-ON'])
    expect((await upload(adar)).adar).not.toHaveProperty('leftOut')
  })
})
