import type { Endpoint, Payload } from 'payload'
import { routingEndpoints } from '@/routing/endpoints'
import { endpointResponse } from '../courseware/helpers'

export const ICT_TOKEN = 'test-ict-token'
process.env.ICT_API_TOKEN = ICT_TOKEN

/** The guarded v1 reads, by the name each is served under. */
const V1_READS = [
  'adars',
  'aircraft-classes',
  'nav-criteria',
  'adrs',
  'cdrs',
  'fixes',
  'airways',
  'departure-procedures',
  'arrival-procedures',
  'airports',
  'scenarios',
  'scenarios/:id',
]

/** The v2 reads, which serve ERAM's records in its files' own terms. */
const V2_READS = ['adars', 'adrs', 'aircraft-classes', 'nav-criteria']

/** The path of every guarded read. */
export const ROUTING_PATHS = [
  ...V1_READS.map((name) => `/routing/v1/${name}`),
  ...V2_READS.map((name) => `/routing/v2/${name}`),
]

/** GETs a guarded routing read as ICT reaches it: with its token, unless another (or none) is given. */
export async function readRouting(
  payload: Payload,
  path: string,
  {
    token = ICT_TOKEN,
    endpoints = routingEndpoints,
  }: { token?: string | null; endpoints?: Endpoint[] } = {},
) {
  const response = await endpointResponse(payload, path, { token, endpoints })
  return { status: response.status, headers: response.headers, body: await response.json() }
}
