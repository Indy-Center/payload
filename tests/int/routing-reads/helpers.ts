import type { Endpoint, Payload } from 'payload'
import { routingEndpoints } from '@/routing/endpoints'
import { endpointResponse } from '../courseware/helpers'

export const ICT_TOKEN = 'test-ict-token'
process.env.ICT_API_TOKEN = ICT_TOKEN

/** The twelve guarded reads, by the name each is served under. */
export const ROUTING_READS = [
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
