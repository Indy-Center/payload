import type { Endpoint, PayloadRequest } from 'payload'
import { hasBearerToken, unauthorized } from '@/bearer-token'

/** A build throws this when what was asked for doesn't exist: a 404 with its message. */
export class NoSuchRecord extends Error {}

type Build<T> = (req: PayloadRequest) => Promise<T>

/**
 * A guarded routing read at `/api/routing/v1/<name>`: ICT's server GETs it with `ICT_API_TOKEN` as
 * a bearer token, and anyone else gets 401 (payload decision 0006). With no token configured,
 * nobody gets in. Every route under `/api/routing/` goes through this or `routingReadV2`, so they
 * all answer alike.
 *
 * The token is the whole check: what a route reads goes past collection access, and says so with
 * `overrideAccess: true` at each Local API call, in `./documents`, `./scenarios`, `./v2/` and
 * `src/public/`.
 *
 * What `build` returns is a contract with ICT, so `T` is a type written for the route, never a
 * `payload-types` type: a renamed field in a collection must not change it.
 *
 * Only GET is registered, so any other method gets Payload's own 404. Nothing may store an answer:
 * it is adaptation data, served to one caller.
 */
export function routingRead<T>(name: string, build: Build<T>): Endpoint {
  return guarded(`/routing/v1/${name}`, name, build)
}

/**
 * The same at `/api/routing/v2/<name>`, for ERAM's records as their files have them. The CMS serves
 * every center's in the terms of the files' schema and holds none back for its shape: ICT decides
 * what each means for a flight, and says so where it can't. v1 has ZID's records alone, in ICT's own
 * shape, which can't carry every record. What isn't an ERAM record is served at v1 only.
 */
export function routingReadV2<T>(name: string, build: Build<T>): Endpoint {
  return guarded(`/routing/v2/${name}`, name, build)
}

function guarded<T>(path: string, name: string, build: Build<T>): Endpoint {
  return {
    path,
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
        req.payload.logger.error({ err: error }, `Routing read /api${path} could not be built.`)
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
