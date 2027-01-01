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
