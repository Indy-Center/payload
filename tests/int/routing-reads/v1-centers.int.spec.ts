import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from './helpers'

/**
 * The v1 reads with two centers' records stored: ZID's are served, and nothing of the other's. Every
 * id is invented, but for the airport codes, the aircraft types and RNAV-DEPARTURE, a criteria v1
 * serves by its id.
 */

let payload: Payload
let zid: User
let zyy: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  const account = (artcc: string) =>
    payload.create({
      collection: 'users',
      data: {
        email: `${artcc.toLowerCase()}@example.com`,
        password: 'example-password',
        roles: ['routing:editor'],
        artccs: [artcc],
      },
    })
  zid = await account('ZID')
  zyy = await account('ZYY')
  await upload(zid, NATIONAL)
})

async function upload(user: User, files: Record<string, string>) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(files)) formData.append(name, new File([text], name))
  const answer = await callEndpoint(payload, '/routing/adaptation-upload', {
    method: 'post',
    token: null,
    user,
    formData,
  })
  expect(answer.body.errors).toBeUndefined()
  expect(answer.status).toBe(200)
}

const classOf = (facility: string, code: string, type: string) => `<AircraftClassCriteria>
  <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID><OwningFacility>${facility}</OwningFacility>
  <ACCAircraftTypeFilter><AircraftType>${type}</AircraftType></ACCAircraftTypeFilter>
</AircraftClassCriteria>`
const criteriaOf = (facility: string, id: string) => `<IERRCriteriaRec>
  <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>${facility}</OwningFacility>
  <GroupID>Q1</GroupID><GroupFacility>ZID</GroupFacility>
</IERRCriteriaRec>`

/** The files every center shares, which hold each center's classes and criteria. */
const NATIONAL = {
  'ACCriteria.xml': `<ACCriteria_Records>
    ${classOf('NAT', 'NATQQ', 'B738')}
    ${classOf('ZID', 'QDCLASS', 'A320')}
    ${classOf('ZYY', 'QYSHARED', 'E170')}
    ${classOf('ZYY', 'QYCLASS', 'DH8D')}
  </ACCriteria_Records>`,
  'IERRCriteria.xml': `<IERRCriteria_Records>
    ${criteriaOf('ZID', 'RNAV-DEPARTURE')}
    ${criteriaOf('ZID', 'QD-CRITERIA')}
    ${criteriaOf('ZYY', 'RNAV-DEPARTURE')}
    ${criteriaOf('ZYY', 'QY-CRITERIA')}
    <IERRGroups><GroupID>Q1</GroupID><OwningFacility>ZID</OwningFacility></IERRGroups>
  </IERRCriteria_Records>`,
}

type Ref = [facility: string, name: string]

/** A center's ADAR.xml and ADR.xml, a record in each, with these classes and this criteria. */
function filesOf(site: string, ids: { adar: string; adr: string }, classes: Ref[], criteria: Ref) {
  const header = `<!-- Local SITE ID : ${site} --><!-- Local Release Version: ${site}1 -->`
  const named = (kind: 'ADAR' | 'ADR') =>
    classes
      .map(
        ([facility, code]) => `<${kind}ACClassCriteriaList>
          <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
          <AircraftClassCriteriaFac>${facility}</AircraftClassCriteriaFac>
          <IsExcluded>false</IsExcluded>
        </${kind}ACClassCriteriaList>`,
      )
      .join('') +
    `<${kind}IERRCriteria>
      <IERRCriteriaID>${criteria[1]}</IERRCriteriaID><IERRFacility>${criteria[0]}</IERRFacility>
    </${kind}IERRCriteria>`
  const altitudes =
    '<UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>'
  return {
    'ADAR.xml': `<ADAR_Records>${header}<ADARRecord><ADAR_ID>${ids.adar}</ADAR_ID>${altitudes}
      <ADARAutoRouteAlphas><RouteString>..QQFIX.</RouteString></ADARAutoRouteAlphas>
      <ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
      <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
      ${named('ADAR')}</ADARRecord></ADAR_Records>`,
    'ADR.xml': `<ADR_Records>${header}<ADRRecord><ADR_ID>${ids.adr}</ADR_ID>${altitudes}
      <ADRAutoRouteAlphas><RouteString>..QQFIX..</RouteString></ADRAutoRouteAlphas>
      <ADRTransitionFix><FixName>QQFIX</FixName><TFixType>Append</TFixType></ADRTransitionFix>
      <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>
      ${named('ADR')}</ADRRecord></ADR_Records>`,
  }
}

const ZID_FILES = filesOf(
  'ZID',
  { adar: 'QDROUTE', adr: 'QDDEP' },
  [
    ['ZID', 'QDCLASS'],
    ['ZYY', 'QYSHARED'],
  ],
  ['ZID', 'RNAV-DEPARTURE'],
)
const ZYY_FILES = filesOf(
  'ZYY',
  { adar: 'QYROUTE', adr: 'QYDEP' },
  [['ZYY', 'QYCLASS']],
  ['ZYY', 'RNAV-DEPARTURE'],
)

const read = async (path: string) => (await readRouting(payload, `/routing/v1/${path}`)).body
const bodies = async () => ({
  adars: await read('adars'),
  narrowed: await read('adars?departure=KCMH&arrival=KIND'),
  adrs: await read('adrs'),
  narrowedAdrs: await read('adrs?departure=KCMH'),
  classes: await read('aircraft-classes'),
  criteria: await read('nav-criteria'),
})

/** What each body names: the ids of its records, and the classes' codes. */
const namesIn = (all: Awaited<ReturnType<typeof bodies>>) => {
  const ids = (records: { id: string }[]) => records.map(({ id }) => id)
  return {
    adars: ids(all.adars.adars),
    narrowed: ids(all.narrowed.adars),
    adrs: ids(all.adrs.adrs),
    narrowedAdrs: ids(all.narrowedAdrs.adrs),
    classes: all.classes.map(({ code }: { code: string }) => code),
    criteria: all.criteria.criteria.map(({ criteria }: { criteria: string }) => criteria),
  }
}

/** A class of another center's that a record of ZID's names is served; one only ZYY's names isn't. */
const ZIDS = {
  adars: ['QDROUTE'],
  narrowed: ['QDROUTE'],
  adrs: ['QDDEP'],
  narrowedAdrs: ['QDDEP'],
  classes: ['NATQQ', 'QDCLASS', 'QYSHARED'],
  criteria: ['qd-criteria', 'rnav-departure'],
}

describe('the v1 reads, once a second center has uploaded', () => {
  it('hold no route, ADR, class or criteria of its, and are what they were', async () => {
    await upload(zid, ZID_FILES)
    const alone = await bodies()
    expect(namesIn(alone)).toEqual(ZIDS)

    await upload(zyy, ZYY_FILES)

    const both = await bodies()
    expect(namesIn(both)).toEqual(ZIDS)
    expect(both).toEqual(alone)
    // ZYY's are stored, so there was something to keep out.
    const ofZyy = { where: { artcc: { equals: 'ZYY' } } }
    expect((await payload.count({ collection: 'adars', ...ofZyy })).totalDocs).toBe(1)
    expect((await payload.count({ collection: 'adrs', ...ofZyy })).totalDocs).toBe(1)
  })

  it('hold none of the routes its editors make by hand, an event’s included', async () => {
    await upload(zid, ZID_FILES)
    await upload(zyy, ZYY_FILES)
    const { docs } = await payload.find({ collection: 'adars', depth: 0, limit: 1 })
    const qyclass = await payload.find({
      collection: 'aircraft-classes',
      where: { code: { equals: 'QYCLASS' } },
    })
    const make = (user: User, data: object) =>
      payload.create({
        collection: 'adars',
        data: {
          routeString: '..QQHAND.',
          departures: docs[0].departures,
          arrivals: docs[0].arrivals,
          ...data,
        } as never,
        user,
        overrideAccess: false,
      })
    const before = await bodies()

    await make(zyy, { order: 1, aircraftClasses: [qyclass.docs[0].id] })
    const event = {
      name: 'Example fly-in',
      start: '2099-06-05T17:00:00.000Z',
      end: '2099-06-05T21:00:00.000Z',
    }
    await make(zyy, { event })
    expect(await bodies()).toEqual(before)

    // One of ZID's is served, and now the class it names.
    await make(zid, { order: 1, aircraftClasses: [qyclass.docs[0].id] })
    const after = namesIn(await bodies())
    expect(after.adars).toHaveLength(2)
    expect(after.classes).toEqual(['NATQQ', 'QDCLASS', 'QYCLASS', 'QYSHARED'])
  })
})
