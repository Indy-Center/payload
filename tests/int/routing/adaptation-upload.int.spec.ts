import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The adaptation upload: a routing editor chooses ERAM's adaptation files, checks what an upload
 * would do, then uploads. Driven through the two endpoints with made-up files.
 */

let payload: Payload
let editor: User
let noRole: User

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
})

async function account(email: string, roles: User['roles'] = []): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles },
  })
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'])
  noRole = await account('nobody@example.com')
})

/** The form as the browser sends it, with `ACCriteria.xml` from this fixture or text, if any. */
async function form(fixture?: string | { text: string }): Promise<FormData> {
  const data = new FormData()
  if (fixture) {
    const text =
      typeof fixture === 'string'
        ? await readFile(path.join(fixtures, fixture), 'utf8')
        : fixture.text
    data.append('ACCriteria.xml', new File([text], 'ACCriteria.xml', { type: 'text/xml' }))
  }
  return data
}

type Fixture = Parameters<typeof form>[0]

const check = async (fixture?: Fixture, user: User | null = editor) =>
  callEndpoint(payload, '/routing/adaptation-upload/check', {
    method: 'post',
    token: null,
    user: user ?? undefined,
    formData: await form(fixture),
  })

const upload = async (fixture?: Fixture, user: User | null = editor) =>
  callEndpoint(payload, '/routing/adaptation-upload', {
    method: 'post',
    token: null,
    user: user ?? undefined,
    formData: await form(fixture),
  })

const messages = (body: { errors?: { message: string }[] }) =>
  (body.errors ?? []).map((error) => error.message)

async function classes() {
  const { docs } = await payload.find({ collection: 'aircraft-classes', sort: 'code', depth: 0 })
  return docs.map(({ code, label, types, editedSinceUpload }) => ({
    code,
    label: label || null,
    types,
    editedSinceUpload,
  }))
}

const classNamed = async (code: string) =>
  (await payload.find({ collection: 'aircraft-classes', where: { code: { equals: code } } }))
    .docs[0]

describe('checking and uploading ACCriteria.xml', () => {
  it('checks without writing, then uploads the national classes and records the release', async () => {
    const checked = await check('accriteria-first.xml')

    expect(checked.status).toBe(200)
    expect(checked.body).toEqual({
      dryRun: true,
      files: {
        accriteria: {
          release: { version: 't101a101', date: '2027-01-15' },
          records: {
            added: ['NATJ', 'NATK', 'NATP'],
            changed: [],
            unchanged: [],
            editedByHand: [],
            skipped: 4,
          },
        },
      },
    })
    expect(await classes()).toEqual([])
    const before = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(before.accriteria?.releaseVersion ?? null).toBeNull()

    const uploaded = await upload('accriteria-first.xml')

    expect(uploaded.status).toBe(200)
    expect(uploaded.body).toEqual({ ...checked.body, dryRun: false })
    expect(await classes()).toEqual([
      { code: 'NATJ', label: null, types: ['A320', 'B738', 'E170'], editedSinceUpload: false },
      { code: 'NATK', label: null, types: ['BE20', 'DH8D'], editedSinceUpload: false },
      { code: 'NATP', label: null, types: ['C172', 'PA28'], editedSinceUpload: false },
    ])
    const after = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(after.accriteria).toMatchObject({
      releaseVersion: 't101a101',
      releaseDate: '2027-01-15',
      uploadedBy: editor.id,
    })
    expect(after.accriteria?.uploadedAt).toEqual(expect.any(String))
    expect(after.airport?.releaseVersion ?? null).toBeNull()
  })

  it('replaces changed types, keeps a class the file leaves out, and keeps labels', async () => {
    await upload('accriteria-first.xml')
    for (const [code, label] of [
      ['NATJ', 'Jets'],
      ['NATP', 'Pistons'],
    ]) {
      const found = await classNamed(code)
      await payload.update({ collection: 'aircraft-classes', id: found.id, data: { label } })
    }

    const second = await upload('accriteria-second.xml')

    expect(second.body.files.accriteria).toEqual({
      release: { version: 't102a102', date: '2027-02-12' },
      records: { added: [], changed: ['NATJ'], unchanged: ['NATK'], editedByHand: [], skipped: 1 },
    })
    expect(await classes()).toEqual([
      { code: 'NATJ', label: 'Jets', types: ['A320', 'B738', 'B39M'], editedSinceUpload: false },
      { code: 'NATK', label: null, types: ['BE20', 'DH8D'], editedSinceUpload: false },
      { code: 'NATP', label: 'Pistons', types: ['C172', 'PA28'], editedSinceUpload: false },
    ])
    const data = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(data.accriteria?.releaseVersion).toBe('t102a102')
  })

  it('names a class edited by hand as about to be overwritten, and clears its marker', async () => {
    await upload('accriteria-first.xml')
    const natj = await classNamed('NATJ')
    await payload.update({
      collection: 'aircraft-classes',
      id: natj.id,
      data: { types: ['A320'] },
      user: editor,
      overrideAccess: false,
    })
    expect((await classNamed('NATJ')).editedSinceUpload).toBe(true)

    const checked = await check('accriteria-second.xml')
    expect(checked.body.files.accriteria.records).toMatchObject({
      changed: ['NATJ'],
      editedByHand: ['NATJ'],
    })
    expect((await classNamed('NATJ')).editedSinceUpload).toBe(true)

    await upload('accriteria-second.xml')
    expect(await classNamed('NATJ')).toMatchObject({
      types: ['A320', 'B738', 'B39M'],
      editedSinceUpload: false,
    })
  })

  it('leaves a hand-added class untouched', async () => {
    await payload.create({
      collection: 'aircraft-classes',
      data: { code: 'NATX', label: 'Hand-made', types: ['C150'] },
      user: editor,
      overrideAccess: false,
    })

    const uploaded = await upload('accriteria-first.xml')

    expect(uploaded.body.files.accriteria.records.added).toEqual(['NATJ', 'NATK', 'NATP'])
    expect(await classNamed('NATX')).toMatchObject({
      label: 'Hand-made',
      types: ['C150'],
      editedSinceUpload: false,
    })
  })

  it('skips other facilities’ classes, NATALL, NATNONE and a class with only a carrier filter', async () => {
    const uploaded = await upload('accriteria-first.xml')
    expect(uploaded.status).toBe(200)
    expect(uploaded.body.files.accriteria.records.skipped).toBe(4)
    const codes = (await classes()).map(({ code }) => code)
    for (const skipped of ['NATALL', 'NATNONE', 'NATC', 'XXJETS']) {
      expect(codes).not.toContain(skipped)
    }
  })

  it('accepts a file without a release in its header, recording the release as unknown', async () => {
    const uploaded = await upload('accriteria-no-release.xml')

    expect(uploaded.status).toBe(200)
    expect(uploaded.body.files.accriteria.release).toEqual({ version: null, date: null })
    expect(uploaded.body.files.accriteria.records.added).toEqual(['NATL'])
    const data = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(data.accriteria?.releaseVersion ?? null).toBeNull()
    expect(data.accriteria?.releaseDate ?? null).toBeNull()
    expect(data.accriteria?.uploadedAt).toEqual(expect.any(String))
  })
})

describe('refusals', () => {
  it('refuses a user with no role, and anyone not signed in, on both endpoints', async () => {
    for (const call of [check, upload]) {
      for (const user of [noRole, null]) {
        const response = await call('accriteria-first.xml', user)
        expect(response.status).toBe(403)
        expect(messages(response.body)).toEqual([
          'Only a routing editor may upload adaptation data.',
        ])
      }
    }
    expect(await classes()).toEqual([])
  })

  it('refuses a file that is not an ACCriteria file, naming its root element', async () => {
    for (const call of [check, upload]) {
      const response = await call('not-accriteria.xml')
      expect(response.status).toBe(400)
      expect(messages(response.body)).toEqual([
        "That isn't an ACCriteria file: its root element is <Airport_Records>.",
      ])
    }
  })

  it('refuses a file that is not XML', async () => {
    const response = await upload({ text: 'code,types\nNATJ,B738\n' })
    expect(response.status).toBe(400)
    expect(messages(response.body)).toEqual(["That isn't an ACCriteria file: it isn't XML."])
  })

  it('writes nothing when a write part-way through fails', async () => {
    const text = (await readFile(path.join(fixtures, 'accriteria-first.xml'), 'utf8')).replace(
      '<AircraftType>PA28</AircraftType>',
      '<AircraftType>TOOLONG</AircraftType>',
    )

    const response = await upload({ text })

    expect(response.status).toBe(400)
    expect(messages(response.body)).toEqual([
      'Aircraft types are two to four letters or digits, such as B738.',
    ])
    expect(await classes()).toEqual([])
    const data = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(data.accriteria?.uploadedAt ?? null).toBeNull()
  })

  it('writes nothing, the release included, when a failure comes after the release is recorded', async () => {
    const updateGlobal = payload.updateGlobal.bind(payload)
    const spy = vi.spyOn(payload, 'updateGlobal').mockImplementation(async (options) => {
      const written = await updateGlobal(options)
      expect(written).toMatchObject({ accriteria: { releaseVersion: 't101a101' } })
      throw new Error('failed after the release was recorded')
    })
    try {
      await expect(upload('accriteria-first.xml')).rejects.toThrow(
        'failed after the release was recorded',
      )
    } finally {
      spy.mockRestore()
    }

    expect(await classes()).toEqual([])
    const data = await payload.findGlobal({ slug: 'adaptation-data' })
    expect(data.accriteria?.uploadedAt ?? null).toBeNull()
  })

  it('refuses a form with no file', async () => {
    for (const call of [check, upload]) {
      const response = await call()
      expect(response.status).toBe(400)
      expect(messages(response.body)).toEqual(['Choose at least one file.'])
    }
  })
})

describe('the adaptation-data Global', () => {
  it('is read by routing editors, not by others, and written by nobody through the API', async () => {
    await expect(
      payload.findGlobal({ slug: 'adaptation-data', user: editor, overrideAccess: false }),
    ).resolves.toBeDefined()
    await expect(
      payload.findGlobal({ slug: 'adaptation-data', user: noRole, overrideAccess: false }),
    ).rejects.toThrow('You are not allowed to perform this action.')
    await expect(
      payload.updateGlobal({
        slug: 'adaptation-data',
        data: { accriteria: { releaseVersion: 'hand' } },
        user: editor,
        overrideAccess: false,
      }),
    ).rejects.toThrow('You are not allowed to perform this action.')
  })
})
