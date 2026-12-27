import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { readPublic } from '../public/helpers'
import { readRouting } from './helpers'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  await payload.create({
    collection: 'fixes',
    data: {
      fixId: 'QXNER',
      region: 'X1',
      kind: 'WAYPOINT',
      latitude: 11,
      longitude: 21,
      inArea: true,
    },
  })
  await payload.create({
    collection: 'fixes',
    data: {
      fixId: 'QXFAR',
      region: 'X2',
      kind: 'WAYPOINT',
      latitude: 40,
      longitude: 50,
      inArea: false,
    },
  })
})

const near = {
  fix: 'QXNER',
  region: 'X1',
  kind: 'WAYPOINT',
  latitude: 11,
  longitude: 21,
  inArea: true,
}
const far = {
  fix: 'QXFAR',
  region: 'X2',
  kind: 'WAYPOINT',
  latitude: 40,
  longitude: 50,
  inArea: false,
}
const release = { version: null, date: null }

describe.each([
  { path: '/routing/v1/fixes', read: readRouting },
  { path: '/public/v1/fixes', read: readPublic },
])('GET /api$path', ({ path, read }) => {
  it('serves every fix without the query', async () => {
    expect((await read(payload, path)).body).toEqual({ release, fixes: [far, near] })
  })

  it('serves only those in the area with inArea=true, in the same shape', async () => {
    const { status, body } = await read(payload, `${path}?inArea=true`)
    expect(status).toBe(200)
    expect(body).toEqual({ release, fixes: [near] })
  })

  it.each(['false', 'x', '', 'TRUE', '1'])('serves every fix with inArea=%s', async (value) => {
    const { status, body } = await read(payload, `${path}?inArea=${value}`)
    expect(status).toBe(200)
    expect(body).toEqual({ release, fixes: [far, near] })
  })

  it('serves only the fixes ids names, leaving out a name nothing has', async () => {
    const { status, body } = await read(payload, `${path}?ids=QXNER,QXGON,QXFAR`)
    expect(status).toBe(200)
    expect(body).toEqual({ release, fixes: [far, near] })
    expect((await read(payload, `${path}?ids=QXNER`)).body).toEqual({ release, fixes: [near] })
  })

  it('serves every fix of a name, whatever its region', async () => {
    await payload.create({
      collection: 'fixes',
      data: {
        fixId: 'QXNER',
        region: 'X3',
        kind: 'WAYPOINT',
        latitude: 12,
        longitude: 22,
        inArea: false,
      },
    })
    expect((await read(payload, `${path}?ids=QXNER`)).body).toEqual({
      release,
      fixes: [near, { ...near, region: 'X3', latitude: 12, longitude: 22, inArea: false }],
    })
  })

  it('matches a name in lower case with spaces around it, once however often given', async () => {
    const { body } = await read(payload, `${path}?ids=%20qxner%20,QXNER,qxNer`)
    expect(body).toEqual({ release, fixes: [near] })
  })

  it.each(['ids=', 'ids=,', 'ids=%20,%20', 'ids=&inArea=true'])(
    'serves no fix with %s',
    async (query) => {
      const { status, body } = await read(payload, `${path}?${query}`)
      expect(status).toBe(200)
      expect(body).toEqual({ release, fixes: [] })
    },
  )

  it('reads every value of ids given more than once', async () => {
    const { body } = await read(payload, `${path}?ids=QXNER&ids=QXGON&ids=QXFAR`)
    expect(body).toEqual({ release, fixes: [far, near] })
  })

  it('serves only the named fixes in the area with ids and inArea=true', async () => {
    const { body } = await read(payload, `${path}?ids=QXFAR,QXNER&inArea=true`)
    expect(body).toEqual({ release, fixes: [near] })
  })
})

it.each(['inArea=true', 'ids=QXNER'])(
  'answers 401 to a guarded read with %s without the token',
  async (query) => {
    const { status, body } = await readRouting(payload, `/routing/v1/fixes?${query}`, {
      token: null,
    })
    expect({ status, body }).toEqual({ status: 401, body: { error: 'Unauthorized' } })
  },
)
