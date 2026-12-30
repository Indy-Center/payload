import { randomUUID } from 'node:crypto'
import { createLocalReq, getPayload, type Endpoint, type Payload } from 'payload'
import config from '@/payload.config'
import type { AtctrainerScenario } from '@/payload-types'

export const TOKEN = 'test-library-token'
process.env.LIBRARY_API_TOKEN = TOKEN

let cached: Payload | null = null

export async function testPayload(): Promise<Payload> {
  cached ??= await getPayload({ config: await config })
  return cached
}

export { resetDatabase } from '@/dev/reset-database'

type CallOptions = {
  token?: string | null
  method?: string
  /** The JSON body, or an Error for `req.json()` to throw. */
  body?: unknown
  /** A multipart body, as a browser's form upload sends it. */
  formData?: FormData
  user?: Awaited<ReturnType<Payload['create']>>
  /** Where to look for the endpoint, when it isn't one of the config's own. */
  endpoints?: Endpoint[]
}

/**
 * Calls one of the CMS's own endpoints the way an HTTP request would reach it, and returns the
 * status and JSON body.
 */
export async function callEndpoint(
  payload: Payload,
  path: string,
  options: CallOptions = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read the JSON freely
): Promise<{ status: number; body: any }> {
  const response = await endpointResponse(payload, path, options)
  return { status: response.status, body: await response.json() }
}

/** As `callEndpoint`, but the whole response, for a test that reads its headers. */
export async function endpointResponse(
  payload: Payload,
  path: string,
  options: CallOptions = {},
): Promise<Response> {
  const method = options.method ?? 'get'
  // A query string becomes `req.query`, as Payload parses it.
  const [pathname, search = ''] = path.split('?')
  path = pathname
  const endpoint = (options.endpoints ?? payload.config.endpoints).find(
    (candidate) => candidate.method === method && matchPath(candidate.path, path) !== null,
  )
  if (!endpoint) throw new Error(`No ${method} endpoint for ${path}`)

  const req = await createLocalReq({}, payload)
  const headers = new Headers()
  const token = options.token === undefined ? TOKEN : options.token
  if (token !== null) headers.set('authorization', `Bearer ${token}`)
  req.headers = headers
  if (options.user) req.user = { ...options.user, collection: 'users' } as typeof req.user
  // An Error for a body is what `req.json()` throws, as for a body that isn't JSON.
  if (options.body instanceof Error) {
    const error = options.body
    req.json = async () => {
      throw error
    }
  } else if (options.body !== undefined) req.json = async () => options.body
  if (options.formData !== undefined) req.formData = async () => options.formData!
  req.routeParams = matchPath(endpoint.path, path) ?? {}
  const params = new URLSearchParams(search)
  req.query = Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key)
      return [key, values.length > 1 ? values : values[0]]
    }),
  )

  return endpoint.handler(req)
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const wanted = pattern.split('/').filter(Boolean)
  const given = path.split('/').filter(Boolean)
  if (wanted.length !== given.length) return null
  const params: Record<string, string> = {}
  for (const [index, part] of wanted.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(given[index])
    else if (part !== given[index]) return null
  }
  return params
}

/**
 * A made-up position, stored as the sync stores one: its vNAS id is `vnas-` and the callsign.
 * Positions are never created by hand, so this writes below access.
 */
export async function position(
  payload: Payload,
  callsign: string,
  {
    name = `${callsign} example`,
    shortName = null,
    override = null,
    retired = false,
  }: {
    name?: string
    /** vNAS's short name. */
    shortName?: string | null
    /** A CMS admin's override, served where vNAS has no short name. */
    override?: string | null
    retired?: boolean
  } = {},
) {
  return payload.create({
    collection: 'positions',
    depth: 0,
    data: {
      vnasId: `vnas-${callsign}`,
      callsign,
      name,
      // The collection's hook sets `shortName` (the one served) and the title.
      vnasShortName: shortName,
      indyShortName: { override },
      title: callsign,
      radioName: 'Example Radio',
      frequency: 118_000_000,
      facilityId: callsign.split('_')[0],
      facilityName: 'Example facility',
      retired,
    },
  })
}

/**
 * A made-up ATCTrainer scenario for a course's scenario to pick, stored as the sync stores one,
 * which is below access. It has no student position unless given one.
 */
export async function atctrainerScenario(
  payload: Payload,
  data: Partial<Omit<AtctrainerScenario, 'id'>> & { name: string },
) {
  return payload.create({
    collection: 'atctrainer-scenarios',
    depth: 0,
    data: {
      vnasId: `made-up-${randomUUID()}`,
      airportCode: 'XYZ',
      studentPositionVnasId: 'vnas-XYZ_GND',
      ...data,
    },
  })
}

/**
 * What a made-up scenario of a course is saved with, but for its course: a pick of its own named
 * `name`, at XYZ with the student on XYZ_GND, and the teacher on XYZ_TWR. The CMS sets the name
 * and student position from the pick; they are here because the types require them.
 */
export async function scenarioSetup(payload: Payload, name: string) {
  const positions = await scenarioPositions(payload)
  const { studentPosition } = positions
  const pick = await atctrainerScenario(payload, { name, studentPosition })
  return { atctrainerScenario: pick.id, name, ...positions }
}

/** XYZ_GND and XYZ_TWR, made the first time they are asked for after a reset. */
async function scenarioPositions(payload: Payload) {
  const idOf = async (callsign: string) => {
    const { docs } = await payload.find({
      collection: 'positions',
      where: { callsign: { equals: callsign } },
      depth: 0,
      limit: 1,
    })
    return (docs[0] ?? (await position(payload, callsign))).id
  }
  return { studentPosition: await idOf('XYZ_GND'), teacherPosition: await idOf('XYZ_TWR') }
}

/** Lexical rich text holding one paragraph. */
export function paragraph(text: string) {
  return {
    root: {
      type: 'root',
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      version: 1,
      children: [
        {
          type: 'paragraph',
          direction: 'ltr' as const,
          format: '' as const,
          indent: 0,
          version: 1,
          textFormat: 0,
          children: [
            { type: 'text', text, detail: 0, format: 0, mode: 'normal', style: '', version: 1 },
          ],
        },
      ],
    },
  }
}
