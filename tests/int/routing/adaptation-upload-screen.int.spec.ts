import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import { openAdaptationUpload } from '@/routing/adaptation/screen'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/**
 * Opening the adaptation upload screen at /admin/adaptation-upload: who may, where everyone else
 * is sent, and the current release it shows above the form.
 */

let payload: Payload

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

async function account(
  email: string,
  roles: User['roles'] = [],
  artccs: string[] = [],
): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles, artccs },
  })
}

describe('who may open the screen', () => {
  it('sends someone not signed in to sign in, and back', async () => {
    expect(await openAdaptationUpload(payload, null)).toEqual({
      redirect: `/admin/login?redirect=${encodeURIComponent('/admin/adaptation-upload')}`,
    })
  })

  it('sends anyone else signed in to the admin’s “not allowed” page', async () => {
    const others: User['roles'][] = [[], ['training:admin'], ['partners:editor']]
    for (const [index, roles] of others.entries()) {
      const user = await account(`other-${index}@example.com`, roles)
      expect(await openAdaptationUpload(payload, user)).toEqual({
        redirect: '/admin/unauthorized',
      })
    }
  })

  it('opens for a routing editor and the CMS admin', async () => {
    const allowed: User['roles'][] = [['routing:editor'], ['cms:admin']]
    for (const [index, roles] of allowed.entries()) {
      const user = await account(`allowed-${index}@example.com`, roles)
      expect(await openAdaptationUpload(payload, user)).toHaveProperty('releases')
    }
  })
})

const never = { version: null, date: null, uploadedAt: null, uploadedBy: null }

describe('the current release', () => {
  it('says each file, and each thing the bundle supplies, was never uploaded', async () => {
    const editor = await account('editor@example.com', ['routing:editor'], ['ZID'])

    expect(await openAdaptationUpload(payload, editor)).toMatchObject({
      releases: [
        { key: 'airport', name: 'Airport.xml', ...never },
        { key: 'accriteria', name: 'ACCriteria.xml', ...never },
        { key: 'ierrcriteria', name: 'IERRCriteria.xml', ...never },
        { key: 'fixes', name: 'Fixes', ...never },
        { key: 'airways', name: 'Airways', ...never },
        { key: 'departureProcedures', name: 'Departure procedures', ...never },
        { key: 'arrivalProcedures', name: 'Arrival procedures', ...never },
        { key: 'cdrs', name: 'CDRs', ...never },
        { key: 'adar', name: 'ADAR.xml', artcc: 'ZID', ...never },
        { key: 'adr', name: 'ADR.xml', artcc: 'ZID', ...never },
      ],
    })
  })

  it('shows the release last uploaded, when and by whom, to another editor too', async () => {
    const uploader = await account('uploader@example.com', ['routing:editor'], ['ZID'])
    const other = await account('other-editor@example.com', ['routing:editor'])
    const formData = new FormData()
    const text = await readFile(path.join(fixtures, 'accriteria-first.xml'), 'utf8')
    formData.append('ACCriteria.xml', new File([text], 'ACCriteria.xml', { type: 'text/xml' }))
    const response = await callEndpoint(payload, '/routing/adaptation-upload', {
      method: 'post',
      token: null,
      user: uploader,
      formData,
    })
    expect(response.status).toBe(200)

    const opening = await openAdaptationUpload(payload, other)

    expect(opening).toMatchObject({
      releases: [
        { key: 'airport', version: null },
        {
          key: 'accriteria',
          version: 't101a101',
          date: '2027-01-15',
          uploadedBy: 'uploader@example.com',
        },
        { key: 'ierrcriteria', version: null },
        { key: 'fixes', version: null },
        { key: 'airways', version: null },
        { key: 'departureProcedures', version: null },
        { key: 'arrivalProcedures', version: null },
        { key: 'cdrs', version: null },
      ],
    })
    if (!('releases' in opening)) throw new Error('refused')
    expect(Date.parse(opening.releases[1].uploadedAt!)).not.toBeNaN()
  })

  it('shows a center’s own files, and who uploaded them, to its editors and the CMS admin', async () => {
    const zid = await account('zid@example.com', ['routing:editor'], ['ZID'])
    const zyy = await account('zyy@example.com', ['routing:editor'], ['ZYY'])
    const both = await account('both@example.com', ['routing:editor'], ['ZYY', 'ZID'])
    const none = await account('none@example.com', ['routing:editor'])
    const admin = await account('admin@example.com', ['cms:admin'])
    const uploadedAt = '2027-01-15T12:30:00.000Z'
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: {
        // The other center's come first, and would show if nothing kept them out.
        centerReleases: [
          { artcc: 'ZYY', file: 'adar', releaseVersion: 'q201', uploadedAt, uploadedBy: zyy.id },
          { artcc: 'ZYY', file: 'adr', releaseVersion: 'q202', uploadedAt, uploadedBy: zyy.id },
          { artcc: 'ZID', file: 'adar', releaseVersion: 'q101', uploadedAt, uploadedBy: zid.id },
        ],
      },
    })
    const centersSeen = async (user: User) => {
      const opening = await openAdaptationUpload(payload, user)
      if (!('releases' in opening)) throw new Error('refused')
      return opening.releases
        .filter(({ artcc }) => artcc)
        .map(({ artcc, name, version, uploadedBy }) => [artcc, name, version, uploadedBy])
    }
    const ofZid = [
      ['ZID', 'ADAR.xml', 'q101', 'zid@example.com'],
      ['ZID', 'ADR.xml', null, null],
    ]
    const ofZyy = [
      ['ZYY', 'ADAR.xml', 'q201', 'zyy@example.com'],
      ['ZYY', 'ADR.xml', 'q202', 'zyy@example.com'],
    ]

    expect(await centersSeen(zid)).toEqual(ofZid)
    expect(await centersSeen(zyy)).toEqual(ofZyy)
    expect(await centersSeen(both)).toEqual([...ofZid, ...ofZyy])
    expect(await centersSeen(admin)).toEqual([...ofZid, ...ofZyy])
    expect(await centersSeen(none)).toEqual([])
  })
})
