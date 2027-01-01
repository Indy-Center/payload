import type { Payload } from 'payload'
import { expect } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint } from '../courseware/helpers'
import { readRouting } from './helpers'

/**
 * Small adaptation files for the v2 reads' tests, for ZID and for ZYY, an invented second center.
 * Their ids, fixes and routes are the tests' own inventions; only the airport codes, the aircraft
 * types, `NATALL` and the national facility `NAT` are real.
 */

/** An editor of both centers, who may upload either one's files and the shared ones. */
export const makeEditor = (payload: Payload): Promise<User> =>
  payload.create({
    collection: 'users',
    data: {
      email: 'editor@example.com',
      password: 'example-password',
      roles: ['routing:editor'],
      artccs: ['ZID', 'ZYY'],
    },
  })

/** Uploads files as the upload screen does; two centers' ADAR.xml go in two uploads. */
export async function upload(payload: Payload, user: User, files: Record<string, string>) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(files)) formData.append(name, new File([text], name))
  const { status, body } = await callEndpoint(payload, '/routing/adaptation-upload', {
    method: 'post',
    token: null,
    user,
    formData,
  })
  expect(body.errors).toBeUndefined()
  expect(status).toBe(200)
}

/** A v2 read's body, as ICT gets it. */
export async function readV2(payload: Payload, name: string) {
  const { status, body } = await readRouting(payload, `/routing/v2/${name}`)
  expect(status).toBe(200)
  return body
}

/** An element for each name with a value, in the order given; an array repeats its element. */
type Elements = { [name: string]: string | number | undefined | Elements | (string | Elements)[] }
export const xml = (elements: Elements): string =>
  Object.entries(elements)
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map((each) =>
        each === undefined
          ? ''
          : `<${name}>${typeof each === 'object' ? xml(each) : each}</${name}>`,
      ),
    )
    .join('')

type Header = { version?: string; date?: string }
const headed = (root: string, site: string, { version, date }: Header, records: string) =>
  `<${root}><!-- Local SITE ID : ${site} -->${
    version ? `<!-- Local Release Version: ${version} -->` : ''
  }${date ? `<!-- Date : ${date} 08:30:00 -->` : ''}${records}</${root}>`

/** A class a record or line names; it is included unless `excluded`. */
export type ClassRef = [facility: string, code: string, excluded?: 'excluded']
const classRefs = (classes: ClassRef[] = []) =>
  classes.map(([facility, code, excluded]) => ({
    AircraftClassCriteriaID: code,
    AircraftClassCriteriaFac: facility,
    IsExcluded: String(excluded === 'excluded'),
  }))

type Shared = {
  order?: number
  lower?: number
  upper?: number
  limit?: number
  /** `..QQFIX.` unless given, or unless the record is silent. */
  route?: string
  silent?: string
  clearance?: string
  classes?: ClassRef[]
  criteria?: [facility: string, id: string, priority?: number][]
  departureContent?: string[]
}

const head = (kind: 'ADAR' | 'ADR', id: string, record: Shared, alphas: Elements = {}) => ({
  [`${kind}_ID`]: id,
  UpperAltitude: record.upper ?? 99900,
  LowerAltitude: record.lower ?? 0,
  Order: record.order ?? 1,
  AutoRouteLimit: record.limit,
  [`${kind}AutoRouteAlphas`]: {
    ClearanceSupportAlphas: record.clearance,
    SilentRouteString: record.silent,
    RouteString: record.route ?? (record.silent ? undefined : '..QQFIX.'),
    ...alphas,
  },
  [`${kind}ACClassCriteriaList`]: classRefs(record.classes),
  [`${kind}IERRCriteria`]: (record.criteria ?? []).map(([facility, id, priority]) => ({
    IERRCriteriaID: id,
    IERRFacility: facility,
    RoutePriority: priority,
  })),
  DepartureContentCriteria: record.departureContent && {
    ContentCriteria: record.departureContent,
  },
})

export type AdrInFile = Shared & {
  procedure?: string
  /** `ADRTransitionFix` elements; one that appends QQFIX unless given. */
  fixes?: Elements[]
  /** What each line has beside a span of two points, all altitudes and a distance of 50. */
  lines?: { id: string; classes?: ClassRef[]; elements?: Elements }[]
}

const point = (Latitude: string) => ({ Latitude, Longitude: '020300000W' })

/** An ADR.xml of records for KCMH, by id. */
export const adrFile = (site: string, records: Record<string, AdrInFile>, header: Header = {}) =>
  headed(
    'ADR_Records',
    site,
    header,
    xml({
      ADRRecord: Object.entries(records).map(([id, record]) => ({
        ...head('ADR', id, record, { DP_ID: record.procedure }),
        ADRTransitionFix: record.fixes ?? [{ FixName: 'QQFIX', TFixType: 'Append' }],
        ADRAirportList: { AirportID: 'KCMH' },
        ADRCrossingLine: (record.lines ?? []).map((line) => ({
          CrossingLineID: line.id,
          UpperAltitude: 99900,
          LowerAltitude: 0,
          CrossingLineApplicability: { ApplicabilityType: 'Direct_Route' },
          TransitionLineDistance: 50,
          ADRLineCoordinates: [point('10000000N'), point('11150000N')],
          ADRLineACCCriteriaList: classRefs(line.classes),
          ...line.elements,
        })),
      })),
    }),
  )

/** A class as ACCriteria.xml defines it, with the filters given and no other. */
export type ClassInFile = {
  facility: string
  id: string
  types?: string[]
  carriers?: string[]
  engines?: string[]
  /** An `ACCPerformanceFilter`'s elements. */
  performance?: Elements
}

/** An ACCriteria.xml of these classes. */
export const classFile = (classes: ClassInFile[]) =>
  headed(
    'ACCriteria_Records',
    'ZID',
    {},
    xml({
      AircraftClassCriteria: classes.map((each) => ({
        AircraftClassCriteriaID: each.id,
        OwningFacility: each.facility,
        ACCAircraftTypeFilter: each.types && { AircraftType: each.types },
        ACCCarrierIdFilter: each.carriers && { CarrierId: each.carriers },
        ACCEngineTypeFilter: each.engines && { EngineType: each.engines },
        ACCPerformanceFilter: each.performance,
      })),
    }),
  )

/** A criteria as IERRCriteria.xml defines it, with its equipment group and no more than is given. */
export type CriteriaInFile = {
  facility: string
  id: string
  /** QQGROUP of the criteria's own facility, which asks for G, unless given. */
  group?: { facility: string; id: string; comm?: string; corequisite?: string; surv?: string }
  qualification?: {
    conjunction: 'AND' | 'OR'
    data: [method: string, navClass: string, phase: string, level: number][]
  }
  capabilities?: string[]
}

/** An IERRCriteria.xml of these criteria. */
export const criteriaFile = (criteria: CriteriaInFile[], header: Header = {}) => {
  const records = criteria.map(({ group, ...each }) => ({
    ...each,
    group: group ?? { facility: each.facility, id: 'QQGROUP', comm: 'G' },
  }))
  return headed(
    'IERRCriteria_Records',
    'ZID',
    header,
    xml({
      IERRCriteriaRec: records.map(({ facility, id, group, qualification, capabilities }) => ({
        IERRCriteriaID: id,
        OwningFacility: facility,
        GroupID: group.id,
        GroupFacility: group.facility,
        NavQualification: qualification && {
          Conjunction: qualification.conjunction,
          NavQualifyData: qualification.data.map(([method, navClass, phase, level]) => ({
            RouteNavMethod: method,
            RouteNavClass: navClass,
            RouteNavPhase: phase,
            RouteNavLevel: level,
          })),
        },
        AdvancedNavCapabilityList: capabilities && { AdvancedNavCapabilityEntry: capabilities },
      })),
      IERRGroups: records.map(({ group }) => ({
        GroupID: group.id,
        OwningFacility: group.facility,
        ICAOCommNavList: group.comm,
        CorequisiteICAOCommNavList: group.corequisite,
        ICAOSurvList: group.surv,
      })),
    }),
  )
}

export type AdarInFile = Shared & { destinationContent?: string[] }

/** An ADAR.xml of routes from KCMH to KIND, by id. */
export const adarFile = (site: string, records: Record<string, AdarInFile>, header: Header = {}) =>
  headed(
    'ADAR_Records',
    site,
    header,
    xml({
      ADARRecord: Object.entries(records).map(([id, record]) => ({
        ...head('ADAR', id, record),
        ADARDepartureList: { AirportID: 'KCMH' },
        ADARArrivalList: { AirportID: 'KIND' },
        DestinationContentCriteria: record.destinationContent && {
          ContentCriteria: record.destinationContent,
        },
      })),
    }),
  )
