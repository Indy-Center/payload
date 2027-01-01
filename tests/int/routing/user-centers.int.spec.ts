import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_120121_user_centers'
import type { User } from '@/payload-types'
import { resetDatabase, testPayload } from '../courseware/helpers'
import { invalid } from '../partners/helpers'

/** The centers a person edits for, and the migration that gives them. ZYY and ZQQ are made up. */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const account = (email: string, roles: User['roles'] = [], artccs: string[] = []) =>
  payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles, artccs },
  })

const artccsOf = async ({ id }: User) =>
  (await payload.findByID({ collection: 'users', id })).artccs ?? []

const setCenters = (someone: User, by: User, artccs: string[]) =>
  payload.update({
    collection: 'users',
    id: someone.id,
    data: { artccs },
    user: by,
    overrideAccess: false,
  })

describe("a person's centers", () => {
  it.each(['cms:admin', 'training:admin'] as const)('are set by a %s', async (role) => {
    const admin = await account('admin@example.com', [role])
    const editor = await account('editor@example.com', ['routing:editor'])

    await setCenters(editor, admin, ['ZID', 'ZYY'])

    expect(await artccsOf(editor)).toEqual(['ZID', 'ZYY'])
  })

  it('are not set by the person, nor by staff who set no roles', async () => {
    await account('admin@example.com', ['cms:admin'])
    const editor = await account('editor@example.com', ['routing:editor'], ['ZYY'])
    const lead = await account('lead@example.com', ['training:lead'])

    await setCenters(editor, editor, ['ZYY', 'ZID'])
    expect(await artccsOf(editor)).toEqual(['ZYY'])
    await setCenters(editor, lead, ['ZID'])
    expect(await artccsOf(editor)).toEqual(['ZYY'])

    const made = await payload.create({
      collection: 'users',
      data: { email: 'new@example.com', password: 'example-password', artccs: ['ZID'] },
      user: lead,
      overrideAccess: false,
    })
    expect(await artccsOf(made)).toEqual([])
  })

  it('are kept in upper-case, each once', async () => {
    const editor = await account('editor@example.com', ['routing:editor'], [' zyy', 'ZQQ', 'ZYY'])
    expect(await artccsOf(editor)).toEqual(['ZYY', 'ZQQ'])
  })

  it.each(['ZY', 'ZYYY', 'Z-Y', ''])('refuses the id %j', async (id) => {
    expect(await invalid(account('editor@example.com', ['routing:editor'], ['ZID', id]))).toEqual([
      'Give each center by its three-character id, such as ZID.',
    ])
  })
})

describe('the migration', () => {
  it('gives every routing editor ZID, and nobody else a center', async () => {
    const editor = await account('editor@example.com', ['routing:editor'])
    const both = await account('both@example.com', ['books:editor', 'routing:editor'])
    const admin = await account('admin@example.com', ['cms:admin'])
    const nobody = await account('nobody@example.com')
    const args = {
      db: (payload.db as unknown as PostgresAdapter).drizzle,
      payload,
      req: {} as PayloadRequest,
    }

    await migration.down(args)
    await migration.up(args)

    expect(await artccsOf(editor)).toEqual(['ZID'])
    expect(await artccsOf(both)).toEqual(['ZID'])
    expect(await artccsOf(admin)).toEqual([])
    expect(await artccsOf(nobody)).toEqual([])
  })
})
