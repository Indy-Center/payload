import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from '../routing-reads/helpers'
import { allDown, allUp } from './named-records-migrations'

/**
 * The whole v1 bodies over rows the migrations carried over, then again once the files those rows
 * came from are uploaded. The rows are written as the CMS stored them before the migrations: a class
 * with no facility, a requirement as one of three names, a crossing line's classes as text. The
 * manual and event routes and the hand-made class are in no file, so no upload rewrites them.
 *
 * Everything here is invented, but for the airport codes, the aircraft types and the three criteria
 * ids the CMS knew by name.
 */

const BODIES = {
  adars: {
    release: { version: 'v204a204', date: '2027-01-15' },
    adars: [
      {
        id: 'QDEVENT',
        source: 'manual',
        routeString: '..QQMMM.',
        departures: ['KORD'],
        arrivals: ['I69'],
        lowerAltitude: 0,
        upperAltitude: 99900,
        aircraftClasses: ['QYLINES'],
        navRequirements: [{ criteria: 'rnav-arrival', priority: 2 }],
        order: null,
        event: {
          name: 'Example fly-in',
          start: '2099-06-05T17:00:00.000Z',
          end: '2099-06-05T21:00:00.000Z',
        },
      },
      {
        id: 'QDMANUAL',
        source: 'manual',
        routeString: '..QQLLL.',
        departures: ['KCMH'],
        arrivals: ['KORD'],
        lowerAltitude: 5000,
        upperAltitude: 16000,
        aircraftClasses: ['QDHAND', 'NATQQ'],
        navRequirements: [{ criteria: 'point-to-point', priority: null }],
        order: 3,
        event: null,
      },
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
    ],
  },
  adrs: {
    release: { version: 'v205a205', date: '2027-01-15' },
    adrs: [
      {
        id: 'QDDEP1',
        airports: ['KCMH', 'I69'],
        lowerAltitude: 11000,
        upperAltitude: 99900,
        aircraftClasses: ['QYLINES'],
        navRequirements: [{ criteria: 'point-to-point', priority: 7 }],
        order: 40,
        autoRouteLimit: 120,
        routeString: '.QQPP4.QQDDD..QQEEE..',
        silentRouteString: null,
        clearanceText: 'INVENTED WORDS',
        procedure: 'QQPP4',
        contentCriteria: ['..QQEEE..QQFFF..'],
        transitionFixes: [{ fix: 'QQDDD', kind: 'implicit', index: 2, procedure: 'QQPP4' }],
        crossingLines: [
          {
            id: 'QDLINE1',
            transitionFix: 'QQDDD',
            distance: 65,
            lowerAltitude: 12000,
            upperAltitude: 23000,
            airports: ['KCMH'],
            aircraftClasses: ['QYLINES', 'NATQQ'],
            applicability: 'direct-or-adapted',
            prefersLine: true,
            routeList: { kind: 'prohibited', routes: [{ type: 'AIRWAY', id: 'X902' }] },
            points: [
              { latitude: 12.5, longitude: -45.25 },
              { latitude: 13, longitude: -45.75 },
            ],
          },
        ],
      },
    ],
  },
  'aircraft-classes': [
    { code: 'NATQQ', label: 'Example jets', types: ['B738', 'A320'], carriers: [] },
    { code: 'NATWW', label: '', types: ['C172'], carriers: [] },
    { code: 'QDHAND', label: 'Made by hand', types: ['BE20'], carriers: [] },
    { code: 'QDHEAVY', label: '', types: ['B744', 'A388'], carriers: [] },
    { code: 'QYLINES', label: '', types: [], carriers: ['QQA', 'QQB'] },
  ],
  'nav-criteria': {
    release: { version: 'v203a203', date: '2027-01-15' },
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
        criteria: 'rnav-arrival',
        equipmentAnyOf: ['W'],
        equipmentAllOf: [],
        surveillanceAnyOf: [],
        qualificationJoin: 'all',
        qualifications: [],
      },
      {
        criteria: 'rnav-departure',
        equipmentAnyOf: ['G', 'I'],
        equipmentAllOf: ['R'],
        surveillanceAnyOf: ['SBL'],
        qualificationJoin: 'any',
        qualifications: [{ navClass: 'RNV', phase: 'D', level: 1 }],
      },
    ],
  },
}

const header = (version: string) => `
  <!-- Local SITE ID        : ZID -->
  <!-- Local Release Version: ${version} -->
  <!-- Date                 : 01-15-2027 08:30:00 -->`

const classOf = (facility: string, code: string, filter: string, item: string, list: string[]) => `
  <AircraftClassCriteria>
    <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
    <OwningFacility>${facility}</OwningFacility>
    <${filter}>${list.map((each) => `<${item}>${each}</${item}>`).join('')}</${filter}>
  </AircraftClassCriteria>`
const typesOf = (facility: string, code: string, ...types: string[]) =>
  classOf(facility, code, 'ACCAircraftTypeFilter', 'AircraftType', types)

const criteriaOf = (id: string, group: string, qualification = '') => `
  <IERRCriteriaRec>
    <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>ZID</OwningFacility>
    <GroupID>${group}</GroupID><GroupFacility>ZID</GroupFacility>${qualification}
  </IERRCriteriaRec>`

const classRef = (element: string, facility: string, code: string) => `
  <${element}>
    <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
    <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
    <IsExcluded>false</IsExcluded>
  </${element}>`

/** The files the rows came from. Each class and criteria is owned as the file says. */
const FILES: Record<string, string> = {
  'ACCriteria.xml': `<ACCriteria_Records>${header('v202a202')}
    ${typesOf('NAT', 'NATQQ', 'B738', 'A320')}
    ${typesOf('NAT', 'NATWW', 'C172')}
    ${typesOf('ZID', 'QDHEAVY', 'B744', 'A388')}
    ${classOf('ZYY', 'QYLINES', 'ACCCarrierIdFilter', 'CarrierId', ['QQA', 'QQB'])}
  </ACCriteria_Records>`,

  'IERRCriteria.xml': `<IERRCriteria_Records>${header('v203a203')}
    ${criteriaOf(
      'RNAV-DEPARTURE',
      'Q1',
      `<NavQualification><Conjunction>OR</Conjunction><NavQualifyData>
        <RouteNavMethod>GNSS</RouteNavMethod><RouteNavClass>RNV</RouteNavClass>
        <RouteNavPhase>D</RouteNavPhase><RouteNavLevel>1</RouteNavLevel>
      </NavQualifyData></NavQualification>`,
    )}
    ${criteriaOf('RNAV-ARRIVAL', 'Q2')}
    ${criteriaOf('POINT-TO-POINT', 'Q3')}
    <IERRGroups>
      <GroupID>Q1</GroupID><OwningFacility>ZID</OwningFacility>
      <ICAOCommNavList>GI</ICAOCommNavList>
      <CorequisiteICAOCommNavList>R</CorequisiteICAOCommNavList>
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
  </IERRCriteria_Records>`,

  'ADAR.xml': `<ADAR_Records>${header('v204a204')}
  <ADARRecord>
    <ADAR_ID>QDROUTE1</ADAR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>18000</LowerAltitude>
    <Order>5</Order>
    <ADARAutoRouteAlphas><RouteString>..QQAAA..QQBBB.</RouteString></ADARAutoRouteAlphas>
    <ADARArrivalList><AirportID>KORD</AirportID></ADARArrivalList>
    <ADARDepartureList><AirportID>KCMH</AirportID><AirportID>I69</AirportID></ADARDepartureList>
    ${classRef('ADARACClassCriteriaList', 'NAT', 'NATQQ')}
    ${classRef('ADARACClassCriteriaList', 'ZID', 'QDHEAVY')}
    <ADARIERRCriteria>
      <IERRCriteriaID>RNAV-DEPARTURE</IERRCriteriaID><IERRFacility>ZID</IERRFacility>
      <RoutePriority>1</RoutePriority>
    </ADARIERRCriteria>
    <ADARIERRCriteria>
      <IERRCriteriaID>RNAV-ARRIVAL</IERRCriteriaID><IERRFacility>ZID</IERRFacility>
    </ADARIERRCriteria>
  </ADARRecord>
  </ADAR_Records>`,

  'ADR.xml': `<ADR_Records>${header('v205a205')}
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
    <ADRAirportList><AirportID>KCMH</AirportID><AirportID>I69</AirportID></ADRAirportList>
    ${classRef('ADRACClassCriteriaList', 'ZYY', 'QYLINES')}
    <DepartureContentCriteria>
      <ContentCriteria>..QQEEE..QQFFF..</ContentCriteria>
    </DepartureContentCriteria>
    <ADRIERRCriteria>
      <IERRCriteriaID>POINT-TO-POINT</IERRCriteriaID><IERRFacility>ZID</IERRFacility>
      <RoutePriority>7</RoutePriority>
    </ADRIERRCriteria>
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
      <ADRLineAirportList><AirportID>KCMH</AirportID></ADRLineAirportList>
      ${classRef('ADRLineACCCriteriaList', 'ZYY', 'QYLINES')}
      ${classRef('ADRLineACCCriteriaList', 'NAT', 'NATQQ')}
    </ADRCrossingLine>
  </ADRRecord>
  </ADR_Records>`,
}

let payload: Payload
let editor: User

async function insert(table: string, row: Record<string, unknown>) {
  const names = Object.keys(row)
  await (payload.db as unknown as PostgresAdapter).pool.query(
    `insert into "${table}" (${names.map((name) => `"${name}"`).join(', ')})
     values (${names.map((_, index) => `$${index + 1}`).join(', ')})`,
    Object.values(row),
  )
}

/** A record's list of values, each its own row. */
async function texts(table: string, parent: string, path: string, values: string[]) {
  for (const [index, text] of values.entries()) {
    await insert(`${table}_texts`, { order: index + 1, parent_id: parent, path, text })
  }
}

/** What a route or an ADR points at, in the column of its collection. */
async function links(
  table: string,
  parent: string,
  path: string,
  column: 'airports_id' | 'aircraft_classes_id',
  ids: string[],
) {
  for (const [index, id] of ids.entries()) {
    await insert(`${table}_rels`, { order: index + 1, parent_id: parent, path, [column]: id })
  }
}

async function requirements(table: string, parent: string, each: [string, number | null][]) {
  for (const [index, [criteria, priority]] of each.entries()) {
    const id = `${parent}-${index}`
    const row = { _order: index + 1, _parent_id: parent, id, criteria, priority }
    await insert(`${table}_nav_requirements`, row)
  }
}

/** The records as the CMS stored them before the migrations, which these tables must be back at. */
async function storeAsBefore(airports: Record<string, string>) {
  const made = async (table: string, row: Record<string, unknown>) => {
    const id = crypto.randomUUID()
    await insert(table, { id, ...row })
    return id
  }
  const classOfCode = async (code: string, label: string, list: string, values: string[]) => {
    const id = await made('aircraft_classes', { code, label })
    await texts('aircraft_classes', id, list, values)
    return id
  }
  const national = await classOfCode('NATQQ', 'Example jets', 'types', ['B738', 'A320'])
  await classOfCode('NATWW', '', 'types', ['C172'])
  const heavy = await classOfCode('QDHEAVY', '', 'types', ['B744', 'A388'])
  const lines = await classOfCode('QYLINES', '', 'carriers', ['QQA', 'QQB'])
  const byHand = await classOfCode('QDHAND', 'Made by hand', 'types', ['BE20'])

  const criteria = (eram_id: string, group: string, qualification_join: string) =>
    made('nav_criteria', { eram_id, group, qualification_join })
  const departure = await criteria('RNAV-DEPARTURE', 'Q1', 'any')
  await texts('nav_criteria', departure, 'equipmentAnyOf', ['G', 'I'])
  await texts('nav_criteria', departure, 'equipmentAllOf', ['R'])
  await texts('nav_criteria', departure, 'surveillanceAnyOf', ['SBL'])
  await insert('nav_criteria_qualifications', {
    _order: 1,
    _parent_id: departure,
    id: 'qualification',
    nav_class: 'RNV',
    phase: 'D',
    level: 1,
    method: 'GNSS',
  })
  const arrival = await criteria('RNAV-ARRIVAL', 'Q2', 'all')
  await texts('nav_criteria', arrival, 'equipmentAnyOf', ['W'])
  const direct = await criteria('POINT-TO-POINT', 'Q3', 'all')
  await texts('nav_criteria', direct, 'equipmentAllOf', ['S'])

  const route = async (
    row: Record<string, unknown>,
    from: string[],
    to: string[],
    classes: string[],
    needs: [string, number | null][],
  ) => {
    const id = await made('adars', row)
    const idsOf = (codes: string[]) => codes.map((code) => airports[code])
    await links('adars', id, 'departures', 'airports_id', idsOf(from))
    await links('adars', id, 'arrivals', 'airports_id', idsOf(to))
    await links('adars', id, 'aircraftClasses', 'aircraft_classes_id', classes)
    await requirements('adars', id, needs)
  }
  await route(
    {
      source: 'adar',
      adar_id: 'QDROUTE1',
      route_string: '..QQAAA..QQBBB.',
      lower_altitude: 18000,
      order: 5,
    },
    ['KCMH', 'I69'],
    ['KORD'],
    [national, heavy],
    [
      ['rnav-departure', 1],
      ['rnav-arrival', null],
    ],
  )
  await route(
    {
      public_id: 'QDMANUAL',
      route_string: '..QQLLL.',
      lower_altitude: 5000,
      upper_altitude: 16000,
      order: 3,
    },
    ['KCMH'],
    ['KORD'],
    [byHand, national],
    [['point-to-point', null]],
  )
  await route(
    {
      public_id: 'QDEVENT',
      route_string: '..QQMMM.',
      event_name: 'Example fly-in',
      event_start: '2099-06-05T17:00:00.000Z',
      event_end: '2099-06-05T21:00:00.000Z',
    },
    ['KORD'],
    ['I69'],
    [lines],
    [['rnav-arrival', 2]],
  )

  const adr = await made('adrs', {
    adr_id: 'QDDEP1',
    route_string: '.QQPP4.QQDDD..QQEEE..',
    clearance_text: 'INVENTED WORDS',
    procedure: 'QQPP4',
    lower_altitude: 11000,
    upper_altitude: 99900,
    order: 40,
    auto_route_limit: 120,
  })
  await links('adrs', adr, 'airports', 'airports_id', [airports.KCMH, airports.I69])
  await links('adrs', adr, 'aircraftClasses', 'aircraft_classes_id', [lines])
  await requirements('adrs', adr, [['point-to-point', 7]])
  await texts('adrs', adr, 'contentCriteria', ['..QQEEE..QQFFF..'])
  await insert('adrs_transition_fixes', {
    _order: 1,
    _parent_id: adr,
    id: 'fix',
    fix: 'QQDDD',
    region: 'X1',
    kind: 'implicit',
    index: 2,
    procedure: 'QQPP4',
  })
  await insert('adrs_crossing_lines', {
    _order: 1,
    _parent_id: adr,
    id: 'line',
    line_id: 'QDLINE1',
    transition_fix: 'QQDDD',
    region: 'X1',
    distance: 65,
    lower_altitude: 12000,
    upper_altitude: 23000,
    applicability: 'direct-or-adapted',
    prefers_line: true,
    route_list_kind: 'prohibited',
  })
  await texts('adrs', adr, 'crossingLines.0.airports', ['KCMH'])
  await texts('adrs', adr, 'crossingLines.0.aircraftClasses', ['QYLINES', 'NATQQ'])
  await insert('adrs_crossing_lines_route_list', {
    _order: 1,
    _parent_id: 'line',
    id: 'listed',
    type: 'AIRWAY',
    route_id: 'X902',
  })
  for (const [index, [latitude, longitude]] of [
    [12.5, -45.25],
    [13, -45.75],
  ].entries()) {
    const row = { _order: index + 1, _parent_id: 'line', id: `point-${index}`, latitude, longitude }
    await insert('adrs_crossing_lines_points', row)
  }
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

const facilities = async () =>
  (await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })).docs.map(
    ({ code, facility }) => [code, facility ?? null],
  )

beforeAll(async () => {
  payload = await testPayload()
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
  // The migrations leave the airports alone, and take the releases back and forward again.
  const airports: Record<string, string> = {}
  for (const code of ['KCMH', 'KORD', 'I69']) {
    const data = code.length === 4 ? { icao: code } : { faa: code }
    airports[code] = (await payload.create({ collection: 'airports', data })).id
  }
  const release = (releaseVersion: string) => ({ releaseVersion, releaseDate: '2027-01-15' })
  await payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      ierrcriteria: release('v203a203'),
      centerReleases: [
        { artcc: 'ZID', file: 'adar', ...release('v204a204') },
        { artcc: 'ZID', file: 'adr', ...release('v205a205') },
      ],
    },
  })

  await allDown(payload)
  try {
    await storeAsBefore(airports)
  } finally {
    await allUp(payload)
  }
})

describe('the v1 bodies after the migrations', () => {
  it('are what they were, before and after the same files are uploaded', async () => {
    expect(await facilities()).toEqual([
      ['NATQQ', 'NAT'],
      ['NATWW', 'NAT'],
      ['QDHAND', null],
      ['QDHEAVY', null],
      ['QYLINES', null],
    ])
    expect(await bodies()).toEqual(BODIES)

    const formData = new FormData()
    for (const [name, text] of Object.entries(FILES)) {
      formData.append(name, new File([text], name, { type: 'text/xml' }))
    }
    const { status, body } = await callEndpoint(payload, '/routing/adaptation-upload', {
      method: 'post',
      token: null,
      user: editor,
      formData,
    })

    expect(body.errors).toBeUndefined()
    expect(status).toBe(200)
    // The files' records are the rows carried over, not new ones beside them.
    for (const file of ['accriteria', 'ierrcriteria', 'adar', 'adr']) {
      expect(body.files[file].records, file).toMatchObject({ added: [] })
    }
    expect(await facilities()).toEqual([
      ['NATQQ', 'NAT'],
      ['NATWW', 'NAT'],
      ['QDHAND', 'ZID'],
      ['QDHEAVY', 'ZID'],
      ['QYLINES', 'ZYY'],
    ])
    expect(await bodies()).toEqual(BODIES)
  })
})
