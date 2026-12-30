import type { Endpoint, PayloadRequest } from 'payload'
import { hasBearerToken, unauthorized } from '@/bearer-token'

/** A build throws this when what was asked for doesn't exist: a 404 with its message. */
export class NoSuchRecord extends Error {}

/**
 * A guarded routing read at `/api/routing/v1/<name>`: ICT's server GETs it with `ICT_API_TOKEN` as
 * a bearer token, and anyone else gets 401 (payload decision 0006). With no token configured,
 * nobody gets in. Every route under `/api/routing/v1/` goes through this, so they all answer alike.
 *
 * The token is the whole check: what a route reads goes past collection access, and says so with
 * `overrideAccess: true` at each Local API call, in `./documents`, `./scenarios` and `src/public/`.
 *
 * What `build` returns is a contract with ICT, so `T` is a type written for the route, never a
 * `payload-types` type: a renamed field in a collection must not change it.
 *
 * Only GET is registered, so any other method gets Payload's own 404. Nothing may store an answer:
 * it is adaptation data, served to one caller.
 */
export function routingRead<T>(name: string, build: (req: PayloadRequest) => Promise<T>): Endpoint {
  return {
    path: `/routing/v1/${name}`,
    method: 'get',
    handler: async (req) => {
      if (!hasBearerToken(req, process.env.ICT_API_TOKEN)) return unauthorized()
      const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
      let body: T
      try {
        body = await build(req)
      } catch (error) {
        if (error instanceof NoSuchRecord) {
          return Response.json({ errors: [{ message: error.message }] }, { status: 404, headers })
        }
        // Never the error's own text: the log is where the cause goes.
        req.payload.logger.error(
          { err: error },
          `Routing read /api/routing/v1/${name} could not be built.`,
        )
        return Response.json(
          { errors: [{ message: `Could not build ${name}.` }] },
          {
            status: 500,
            headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
          },
        )
      }
      return Response.json(body, { headers })
    },
  }
}
