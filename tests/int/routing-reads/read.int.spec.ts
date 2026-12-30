import { handleEndpoints, type Payload, type PayloadRequest } from 'payload'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import config from '@/payload.config'
import { publicEndpoints } from '@/public/endpoints'
import { routingEndpoints } from '@/routing/endpoints'
import { routingRead } from '@/routing/read'
import { TOKEN as LIBRARY_TOKEN, resetDatabase, testPayload } from '../courseware/helpers'
import { expectPublicHeaders, readPublic } from '../public/helpers'
import { ICT_TOKEN, ROUTING_READS, readRouting } from './helpers'

let payload: Payload

/** A path with `:id` naming the one record there is to read. */
const filled = (path: string) => path.replace(':id', 'made-up')

beforeAll(async () => {
  payload = await testPayload()
  await resetDatabase(payload)
  await payload.create({
    collection: 'atctrainer-scenarios',
    data: { vnasId: 'made-up', name: 'Invented', studentPositionVnasId: 'vnas-XYZ_GND' },
  })
})

// Some tests unset the token.
afterEach(() => {
  process.env.ICT_API_TOKEN = ICT_TOKEN
  vi.restoreAllMocks()
})

type Widget = { code: string; name: string }

const UNAUTHORIZED = { error: 'Unauthorized' }

describe('routingRead', () => {
  it('registers a GET at /routing/v1/<name>', () => {
    const endpoint = routingRead('widgets', async () => [])
    expect(endpoint.path).toBe('/routing/v1/widgets')
    expect(endpoint.method).toBe('get')
  })

  it('answers the build, never stored, to a request carrying the token', async () => {
    const endpoint = routingRead<Widget[]>('widgets', async () => [
      { code: 'W1', name: 'First widget' },
    ])

    const { status, headers, body } = await readRouting(payload, endpoint.path, {
      endpoints: [endpoint],
    })

    expect(status).toBe(200)
    expect(body).toEqual([{ code: 'W1', name: 'First widget' }])
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('cache-control')).toBe('private, no-store')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect([...headers.keys()].filter((key) => key.startsWith('access-control-'))).toEqual([])
  })

  it('answers 401 without building, to no token, a wrong one or another app’s', async () => {
    let built: PayloadRequest | undefined
    const endpoint = routingRead<Widget[]>('widgets', async (req) => {
      built = req
      return []
    })

    for (const token of [null, 'wrong', '', LIBRARY_TOKEN]) {
      const { status, body } = await readRouting(payload, endpoint.path, {
        token,
        endpoints: [endpoint],
      })
      expect({ status, body }).toEqual({ status: 401, body: UNAUTHORIZED })
    }
    expect(built).toBeUndefined()
  })

  it('answers 500, never stored and without the error text, and logs it, when the build throws', async () => {
    const error = vi.spyOn(payload.logger, 'error').mockImplementation(() => {})
    const failure = new Error('relation "widgets" does not exist')
    const endpoint = routingRead<Widget[]>('widgets', async () => {
      throw failure
    })

    const { status, headers, body } = await readRouting(payload, endpoint.path, {
      endpoints: [endpoint],
    })

    expect(status).toBe(500)
    expect(body).toEqual({ errors: [{ message: 'Could not build widgets.' }] })
    expect(headers.get('cache-control')).toBe('no-store')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(error).toHaveBeenCalledWith(
      { err: failure },
      'Routing read /api/routing/v1/widgets could not be built.',
    )
  })
})

describe('the guarded routing reads', () => {
  it('are the twelve ICT reads, each a GET under /routing/v1/', () => {
    expect(routingEndpoints.map(({ path, method }) => ({ path, method }))).toEqual(
      ROUTING_READS.map((name) => ({ path: `/routing/v1/${name}`, method: 'get' })),
    )
  })

  describe.each(ROUTING_READS)('%s', (name) => {
    const read = (token: string | null) =>
      readRouting(payload, filled(`/routing/v1/${name}`), { token })

    it('answers 401 with no header', async () => {
      const { status, body } = await read(null)
      expect({ status, body }).toEqual({ status: 401, body: UNAUTHORIZED })
    })

    it('answers 401 with a wrong token', async () => {
      const { status, body } = await read('wrong')
      expect({ status, body }).toEqual({ status: 401, body: UNAUTHORIZED })
    })

    it('answers 401 while ICT_API_TOKEN is unset', async () => {
      delete process.env.ICT_API_TOKEN
      for (const token of [ICT_TOKEN, '']) {
        const { status, body } = await read(token)
        expect({ status, body }).toEqual({ status: 401, body: UNAUTHORIZED })
      }
    })

    it('answers 200 with the token, never stored', async () => {
      const { status, headers } = await read(ICT_TOKEN)
      expect(status).toBe(200)
      expect(headers.get('cache-control')).toBe('private, no-store')
    })
  })

  // Through Payload's own router, as a real request arrives, rather than calling the handler. The
  // GET is the control: it shows the router finds these paths, so the 404s are about the method.
  const request = (path: string, init: RequestInit = {}) =>
    handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api${path}`, {
        ...init,
        headers: { authorization: `Bearer ${ICT_TOKEN}` },
      }),
    })

  it('answer a GET carrying the token through the router, and 401 one without it', async () => {
    for (const { path } of routingEndpoints) {
      expect((await request(filled(path))).status).toBe(200)
      const anonymous = await handleEndpoints({
        config,
        request: new Request(`http://localhost:3000/api${filled(path)}`),
      })
      expect(anonymous.status).toBe(401)
    }
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    "give %s Payload's 404, even with the token",
    async (method) => {
      for (const { path } of routingEndpoints) {
        const response = await request(filled(path), { method })
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ message: `Route not found "/api${filled(path)}"` })
      }
    },
  )

  it('leave every public read answering as before, with no token', async () => {
    expect(publicEndpoints.map(({ path }) => path)).toEqual(
      [
        'credentials',
        'positions',
        'routes',
        'aircraft-classes',
        'nav-criteria',
        'adrs',
        'cdrs',
        'fixes',
        'airways',
        'departure-procedures',
      ].map((name) => `/public/v1/${name}`),
    )
    for (const { path } of publicEndpoints) {
      const { status, headers } = await readPublic(payload, path)
      expect(status).toBe(200)
      expectPublicHeaders(headers, 300)
    }
  })

  it('never serve airports publicly', () => {
    expect(publicEndpoints.map(({ path }) => path)).not.toContain('/public/v1/airports')
  })
})
