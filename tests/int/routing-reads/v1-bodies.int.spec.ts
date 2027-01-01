import type { Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { listOf, stubList } from '../routing/ourairports'
import { readRouting } from './helpers'

/**
 * The whole body of each v1 read of ERAM's records, for one set of files shaped as ZID's are. v1
 * stays as it is until ICT stops reading it, so `BODIES` is not edited when the store or a builder
 * changes. What another center uploads must not change it either: to show that, add the center's
 * files to `UPLOADS`.
 *
 * Every id, class, criteria, fix, procedure and position here is invented, but for the airport
 * codes, the aircraft types and the three criteria ids the CMS knows by name.
 */

type Files = Record<string, string>

const header = (site: string, version: string) => `
 <!-- Local SITE ID        : ${site} -->
 <!-- Local Release Version: ${version} -->
 <!-- Date                 : 01-15-2027 08:30:00 -->`

const airport = (id: string, latitude: string, longitude: string) => `
  <AirportData>
    <AirportId>${id}</AirportId><IcaoCode>K9</IcaoCode><ArtccId>ZID</ArtccId>
    <Latitude>${latitude}</Latitude><Longitude>${longitude}</Longitude>
    <IsIcaoAirport>${id.length === 4}</IsIcaoAirport>
  </AirportData>`

const list = (filter: string, item: string, values: string[]) =>
  `<${filter}>${values.map((value) => `<${item}>${value}</${item}>`).join('')}</${filter}>`
const types = (...values: string[]) => list('ACCAircraftTypeFilter', 'AircraftType', values)
const carriers = (...values: string[]) => list('ACCCarrierIdFilter', 'CarrierId', values)
const engines = (...values: string[]) => list('ACCEngineTypeFilter', 'EngineType', values)

const classOf = (facility: string, code: string, ...filters: string[]) => `
  <AircraftClassCriteria>
    <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
    <OwningFacility>${facility}</OwningFacility>${filters.join('')}
  </AircraftClassCriteria>`

const criteria = (facility: string, id: string, group: string, qualification = '') => `
  <IERRCriteriaRec>
    <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>${facility}</OwningFacility>
    <GroupID>${group}</GroupID><GroupFacility>${facility}</GroupFacility>${qualification}
  </IERRCriteriaRec>`

const qualification = (join: string, ...data: [string, string, string, string][]) =>
  `<NavQualification><Conjunction>${join}</Conjunction>${data
    .map(
      ([method, navClass, phase, level]) =>
        `<NavQualifyData><RouteNavMethod>${method}</RouteNavMethod><RouteNavClass>${navClass}</RouteNavClass><RouteNavPhase>${phase}</RouteNavPhase><RouteNavLevel>${level}</RouteNavLevel></NavQualifyData>`,
    )
    .join('')}</NavQualification>`

/** A list's reference to a class, included. */
const classRef = (element: string, facility: string, code: string) => `
    <${element}>
      <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
      <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
      <IsExcluded>false</IsExcluded>
    </${element}>`

const criteriaRef = (element: string, id: string, priority?: number) => `
    <${element}>
      <IERRCriteriaID>${id}</IERRCriteriaID><IERRFacility>ZID</IERRFacility>
      ${priority === undefined ? '' : `<RoutePriority>${priority}</RoutePriority>`}
    </${element}>`

const airportRefs = (element: string, ...ids: string[]) =>
  `<${element}>${ids.map((id) => `<AirportID>${id}</AirportID>`).join('')}</${element}>`

const ZID: Files = {
  'Airport.xml': `<Airport_Records>${header('ZID', 'v101a101')}
    ${airport('KCMH', '39000000N', '082000000W')}
    ${airport('KIND', '39300000N', '086000000W')}
    ${airport('I69', '39150000N', '084150000W')}
    ${airport('KORD', '41000000N', '087000000W')}
  </Airport_Records>`,

  'ACCriteria.xml': `<ACCriteria_Records>${header('ZID', 'v102a102')}
    ${classOf('NAT', 'NATALL')}
    ${classOf('NAT', 'NATNONE')}
    ${classOf('NAT', 'NATQQ', types('B738', 'A320'))}
    ${classOf('NAT', 'NATWW', types('C172'))}
    ${classOf('ZID', 'QDHEAVY', types('B744', 'A388'))}
    ${classOf('ZYY', 'QYLINES', carriers('QQA', 'QQB'))}
    ${classOf('ZYY', 'QYUNNAMED', types('E170'))}
    ${classOf('ZID', 'QDLINEONLY', types('BE20'))}
    ${classOf('ZYY', 'QYTURBINE', types('DH8D'), engines('T', 'J'))}
    ${classOf('ZYY', 'QYBOTH', types('DH8D'), carriers('QQC'))}
    ${classOf('ZYY', 'QYEMPTY')}
  </ACCriteria_Records>`,

  'IERRCriteria.xml': `<IERRCriteria_Records>${header('ZID', 'v103a103')}
    ${criteria('ZID', 'RNAV-DEPARTURE', 'Q1', qualification('AND', ['GNSS', 'RNV', 'D', '1'], ['DME_DME_IRU', 'RNP', 'E', '2']))}
    ${criteria('ZID', 'RNAV-ARRIVAL', 'Q2', qualification('OR', ['Unspecified', 'RNV', 'A', '3']))}
    ${criteria('ZID', 'POINT-TO-POINT', 'Q3')}
    ${criteria('ZID', 'QD-UNNAMED', 'Q3')}
    ${criteria('ZYY', 'RNAV-DEPARTURE', 'Q1')}
    ${criteria('ZYY', 'QY-OTHER', 'Q1')}
    <IERRGroups>
      <GroupID>Q1</GroupID><OwningFacility>ZID</OwningFacility>
      <ICAOCommNavList>GI</ICAOCommNavList>
      <CorequisiteICAOCommNavList>RD</CorequisiteICAOCommNavList>
      <ICAOSurvList>SBL</ICAOSurvList>
    </IERRGroups>
    <IERRGroups>
      <GroupID>Q2</GroupID><OwningFacility>ZID</OwningFacility>
      <ICAOCommNavList>W</ICAOCommNavList>
    </IERRGroups>
    <IERRGroups>
      <GroupID>Q3</GroupID><OwningFacility>ZID</OwningFacility>
      <CorequisiteICAOCommNavList>S</CorequisiteICAOCommNavList>
    </IERRGroups>
    <IERRGroups>
      <GroupID>Q1</GroupID><OwningFacility>ZYY</OwningFacility>
      <ICAOCommNavList>YZ</ICAOCommNavList>
    </IERRGroups>
  </IERRCriteria_Records>`,

  'ADAR.xml': `<ADAR_Records>${header('ZID', 'v104a104')}
  <ADARRecord>
    <ADAR_ID>QDROUTE1</ADAR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>18000</LowerAltitude>
    <Order>5</Order><AutoRouteLimit>650</AutoRouteLimit>
    <ADARAutoRouteAlphas><RouteString>..QQAAA..QQBBB.</RouteString></ADARAutoRouteAlphas>
    ${airportRefs('ADARArrivalList', 'KORD')}
    ${airportRefs('ADARDepartureList', 'KCMH', 'I69')}
    ${classRef('ADARACClassCriteriaList', 'NAT', 'NATQQ')}
    ${classRef('ADARACClassCriteriaList', 'ZID', 'QDHEAVY')}
    ${criteriaRef('ADARIERRCriteria', 'RNAV-DEPARTURE', 1)}
    ${criteriaRef('ADARIERRCriteria', 'RNAV-ARRIVAL')}
    <UserComment>Invented, and not served.</UserComment>
  </ADARRecord>
  <ADARRecord>
    <ADAR_ID>QDROUTE2</ADAR_ID>
    <UpperAltitude>17000</UpperAltitude><LowerAltitude>0</LowerAltitude>
    <Order>6</Order>
    <ADARAutoRouteAlphas><RouteString>..QQCCC.</RouteString></ADARAutoRouteAlphas>
    ${airportRefs('ADARArrivalList', 'KIND', 'KCMH')}
    ${airportRefs('ADARDepartureList', 'KORD')}
    ${classRef('ADARACClassCriteriaList', 'NAT', 'NATALL')}
  </ADARRecord>
  </ADAR_Records>`,

  'ADR.xml': `<ADR_Records>${header('ZID', 'v105a105')}
  <ADRRecord>
    <ADR_ID>QDDEP1</ADR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>11000</LowerAltitude>
    <Order>40</Order><AutoRouteLimit>120</AutoRouteLimit>
    <ADRAutoRouteAlphas>
      <ClearanceSupportAlphas>INVENTED WORDS</ClearanceSupportAlphas>
      <RouteString>.QQPP4.QQDDD..QQEEE..</RouteString>
      <DP_ID>QQPP4</DP_ID>
    </ADRAutoRouteAlphas>
    <ADRTransitionFix>
      <FixName>QQDDD</FixName><ICAOCode>X1</ICAOCode>
      <TFixType>Implicit</TFixType><TFixIndex>2</TFixIndex><TFixRoute>QQPP4</TFixRoute>
    </ADRTransitionFix>
    <ADRTransitionFix>
      <FixName>QQEEE</FixName><ICAOCode>X1</ICAOCode><TFixType>Append</TFixType>
    </ADRTransitionFix>
    ${airportRefs('ADRAirportList', 'KCMH', 'I69')}
    ${classRef('ADRACClassCriteriaList', 'NAT', 'NATQQ')}
    ${classRef('ADRACClassCriteriaList', 'ZYY', 'QYLINES')}
    <DepartureContentCriteria>
      <ContentCriteria>..QQEEE..QQFFF..</ContentCriteria>
      <ContentCriteria>..QQGGG..</ContentCriteria>
    </DepartureContentCriteria>
    ${criteriaRef('ADRIERRCriteria', 'POINT-TO-POINT', 7)}
    <ADRCrossingLine>
      <CrossingLineID>QDLINE1</CrossingLineID>
      <UpperAltitude>23000</UpperAltitude><LowerAltitude>12000</LowerAltitude>
      <CrossingLineApplicability>
        <ApplicabilityType>Direct_Or_Adapted_Route</ApplicabilityType>
        <PriorityInd>true</PriorityInd>
        <RouteList>
          <RouteListType>Prohibited</RouteListType>
          <RouteListEntry><RouteType>AIRWAY</RouteType><RouteID>X902</RouteID></RouteListEntry>
        </RouteList>
      </CrossingLineApplicability>
      <ADRCrossingLineTransFix><FixID>QQDDD</FixID><ICAOCode>X1</ICAOCode></ADRCrossingLineTransFix>
      <TransitionLineDistance>65</TransitionLineDistance>
      <ADRLineCoordinates>
        <Latitude>12300000N</Latitude><Longitude>045150000W</Longitude>
      </ADRLineCoordinates>
      <ADRLineCoordinates>
        <Latitude>13000000N</Latitude><Longitude>045450000W</Longitude>
      </ADRLineCoordinates>
      ${airportRefs('ADRLineAirportList', 'KCMH')}
      ${classRef('ADRLineACCCriteriaList', 'NAT', 'NATQQ')}
      ${classRef('ADRLineACCCriteriaList', 'ZID', 'QDLINEONLY')}
    </ADRCrossingLine>
    <ADRCrossingLine>
      <CrossingLineID>QDLINE2</CrossingLineID>
      <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude>
      <CrossingLineApplicability>
        <ApplicabilityType>Direct_Route</ApplicabilityType><PriorityInd>false</PriorityInd>
      </CrossingLineApplicability>
      <ADRCrossingLineTransFix><FixID>QQEEE</FixID><ICAOCode>X1</ICAOCode></ADRCrossingLineTransFix>
      <TransitionLineDistance>110</TransitionLineDistance>
      <ADRLineCoordinates>
        <Latitude>10000000N</Latitude><Longitude>020000000W</Longitude>
      </ADRLineCoordinates>
      <ADRLineCoordinates>
        <Latitude>11000000N</Latitude><Longitude>020000000W</Longitude>
      </ADRLineCoordinates>
      ${airportRefs('ADRLineAirportList', 'I69')}
      ${classRef('ADRLineACCCriteriaList', 'NAT', 'NATALL')}
    </ADRCrossingLine>
  </ADRRecord>
  <ADRRecord>
    <ADR_ID>QDDEP2</ADR_ID>
    <UpperAltitude>10000</UpperAltitude><LowerAltitude>0</LowerAltitude>
    <Order>41</Order>
    <ADRAutoRouteAlphas><SilentRouteString>..QQHHH..</SilentRouteString></ADRAutoRouteAlphas>
    <ADRTransitionFix>
      <FixName>QQHHH</FixName><ICAOCode>X1</ICAOCode>
      <TFixType>Explicit</TFixType><TFixIndex>3</TFixIndex>
    </ADRTransitionFix>
    ${airportRefs('ADRAirportList', 'KIND')}
    ${classRef('ADRACClassCriteriaList', 'NAT', 'NATALL')}
  </ADRRecord>
  </ADR_Records>`,
}

/**
 * A second center's own files. v1 could carry both records, and the class and the criteria they name
 * are that center's, so each would show in a body if v1 served more than ZID's.
 */
const ZYY: Files = {
  'ADAR.xml': `<ADAR_Records>${header('ZYY', 'v204a204')}
  <ADARRecord>
    <ADAR_ID>QYROUTE1</ADAR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude>
    <Order>1</Order>
    <ADARAutoRouteAlphas><RouteString>..QQYYA..QQYYB.</RouteString></ADARAutoRouteAlphas>
    ${airportRefs('ADARArrivalList', 'KORD')}
    ${airportRefs('ADARDepartureList', 'KCMH')}
    ${classRef('ADARACClassCriteriaList', 'ZYY', 'QYUNNAMED')}
    <ADARIERRCriteria>
      <IERRCriteriaID>RNAV-DEPARTURE</IERRCriteriaID><IERRFacility>ZYY</IERRFacility>
    </ADARIERRCriteria>
  </ADARRecord>
  </ADAR_Records>`,

  'ADR.xml': `<ADR_Records>${header('ZYY', 'v205a205')}
  <ADRRecord>
    <ADR_ID>QYDEP1</ADR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude>
    <Order>1</Order>
    <ADRAutoRouteAlphas><RouteString>..QQYYC..</RouteString></ADRAutoRouteAlphas>
    <ADRTransitionFix>
      <FixName>QQYYC</FixName><ICAOCode>X1</ICAOCode><TFixType>Append</TFixType>
    </ADRTransitionFix>
    ${airportRefs('ADRAirportList', 'KCMH')}
    ${classRef('ADRACClassCriteriaList', 'ZYY', 'QYUNNAMED')}
    <ADRIERRCriteria>
      <IERRCriteriaID>RNAV-DEPARTURE</IERRCriteriaID><IERRFacility>ZYY</IERRFacility>
    </ADRIERRCriteria>
  </ADRRecord>
  </ADR_Records>`,
}

/** The uploads, in order. */
const UPLOADS: Files[] = [ZID, ZYY]

const BODIES = {
  adars: {
    release: { version: 'v104a104', date: '2027-01-15' },
    adars: [
      {
        id: 'QDROUTE1',
        source: 'adar',
        routeString: '..QQAAA..QQBBB.',
        departures: ['KCMH', 'I69'],
        arrivals: ['KORD'],
        lowerAltitude: 18000,
        upperAltitude: 99900,
        aircraftClasses: ['NATQQ', 'QDHEAVY'],
        navRequirements: [
          { criteria: 'rnav-departure', priority: 1 },
          { criteria: 'rnav-arrival', priority: null },
        ],
        order: 5,
        event: null,
      },
      {
        id: 'QDROUTE2',
        source: 'adar',
        routeString: '..QQCCC.',
        departures: ['KORD'],
        arrivals: ['KIND', 'KCMH'],
        lowerAltitude: 0,
        upperAltitude: 17000,
        aircraftClasses: [],
        navRequirements: [],
        order: 6,
        event: null,
      },
    ],
  },
  adrs: {
    release: { version: 'v105a105', date: '2027-01-15' },
    adrs: [
      {
        id: 'QDDEP1',
        airports: ['KCMH', 'I69'],
        lowerAltitude: 11000,
        upperAltitude: 99900,
        aircraftClasses: ['NATQQ', 'QYLINES'],
        navRequirements: [{ criteria: 'point-to-point', priority: 7 }],
        order: 40,
        autoRouteLimit: 120,
        routeString: '.QQPP4.QQDDD..QQEEE..',
        silentRouteString: null,
        clearanceText: 'INVENTED WORDS',
        procedure: 'QQPP4',
        contentCriteria: ['..QQEEE..QQFFF..', '..QQGGG..'],
        transitionFixes: [
          { fix: 'QQDDD', kind: 'implicit', index: 2, procedure: 'QQPP4' },
          { fix: 'QQEEE', kind: 'append', index: null, procedure: null },
        ],
        crossingLines: [
          {
            id: 'QDLINE1',
            transitionFix: 'QQDDD',
            distance: 65,
            lowerAltitude: 12000,
            upperAltitude: 23000,
            airports: ['KCMH'],
            aircraftClasses: ['NATQQ', 'QDLINEONLY'],
            applicability: 'direct-or-adapted',
            prefersLine: true,
            routeList: { kind: 'prohibited', routes: [{ type: 'AIRWAY', id: 'X902' }] },
            points: [
              { latitude: 12.5, longitude: -45.25 },
              { latitude: 13, longitude: -45.75 },
            ],
          },
          {
            id: 'QDLINE2',
            transitionFix: 'QQEEE',
            distance: 110,
            lowerAltitude: 0,
            upperAltitude: 99900,
            airports: ['I69'],
            aircraftClasses: [],
            applicability: 'direct',
            prefersLine: false,
            routeList: null,
            points: [
              { latitude: 10, longitude: -20 },
              { latitude: 11, longitude: -20 },
            ],
          },
        ],
      },
      {
        id: 'QDDEP2',
        airports: ['KIND'],
        lowerAltitude: 0,
        upperAltitude: 10000,
        aircraftClasses: [],
        navRequirements: [],
        order: 41,
        autoRouteLimit: null,
        routeString: null,
        silentRouteString: '..QQHHH..',
        clearanceText: null,
        procedure: null,
        contentCriteria: [],
        transitionFixes: [{ fix: 'QQHHH', kind: 'explicit', index: 3, procedure: null }],
        crossingLines: [],
      },
    ],
  },
  // The national classes, and those a route or an ADR names; not one only a crossing line names.
  'aircraft-classes': [
    { code: 'NATQQ', label: '', types: ['B738', 'A320'], carriers: [] },
    { code: 'NATWW', label: '', types: ['C172'], carriers: [] },
    { code: 'QDHEAVY', label: '', types: ['B744', 'A388'], carriers: [] },
    { code: 'QYLINES', label: '', types: [], carriers: ['QQA', 'QQB'] },
  ],
  // ZID's, the one no route names among them.
  'nav-criteria': {
    release: { version: 'v103a103', date: '2027-01-15' },
    criteria: [
      {
        criteria: 'point-to-point',
        equipmentAnyOf: [],
        equipmentAllOf: ['S'],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
      {
        criteria: 'qd-unnamed',
        equipmentAnyOf: [],
        equipmentAllOf: ['S'],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
      {
        criteria: 'rnav-arrival',
        equipmentAnyOf: ['W'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        qualificationJoin: 'any',
        qualifications: [{ navClass: 'RNV', phase: 'A', level: 3 }],
      },
      {
        criteria: 'rnav-departure',
        equipmentAnyOf: ['G', 'I'],
        equipmentAllOf: ['R', 'D'],
        surveillanceAnyOf: ['SBL'],
        qualificationJoin: 'all',
        qualifications: [
          { navClass: 'RNV', phase: 'D', level: 1 },
          { navClass: 'RNP', phase: 'E', level: 2 },
        ],
      },
    ],
  },
}

let payload: Payload
let editor: User

async function upload(files: Files) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(files)) {
    formData.append(name, new File([text], name, { type: 'text/xml' }))
  }
  const answer = await callEndpoint(payload, '/routing/adaptation-upload', {
    method: 'post',
    token: null,
    user: editor,
    formData,
  })
  expect(answer.body.errors).toBeUndefined()
  expect(answer.status).toBe(200)
}

/** Each body, its records in the order of their ids: a body's own order is no part of the contract. */
async function bodies() {
  const read = async (name: string) => {
    const { status, body } = await readRouting(payload, `/routing/v1/${name}`)
    expect(status).toBe(200)
    return body
  }
  const by =
    <Key extends string>(key: Key) =>
    (a: Record<Key, string>, b: Record<Key, string>) =>
      a[key] < b[key] ? -1 : 1
  const adars = await read('adars')
  const adrs = await read('adrs')
  const classes = await read('aircraft-classes')
  const navCriteria = await read('nav-criteria')
  return {
    adars: { ...adars, adars: adars.adars.sort(by('id')) },
    adrs: { ...adrs, adrs: adrs.adrs.sort(by('id')) },
    'aircraft-classes': classes.sort(by('code')),
    'nav-criteria': { ...navCriteria, criteria: navCriteria.criteria.sort(by('criteria')) },
  }
}

beforeAll(async () => {
  payload = await testPayload()
  // An Airport.xml is followed by the OurAirports lookup: its list has no airports in it.
  stubList(listOf([]))
  await resetDatabase(payload)
  editor = await payload.create({
    collection: 'users',
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID', 'ZYY'],
    },
  })
  for (const files of UPLOADS) await upload(files)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('the v1 reads of ERAM’s records', () => {
  it('serve these bodies, whole', async () => {
    expect(await bodies()).toEqual(BODIES)
  })

  it('serve them again after the same files are uploaded again', async () => {
    for (const files of UPLOADS) await upload(files)
    expect(await bodies()).toEqual(BODIES)
  })
})
