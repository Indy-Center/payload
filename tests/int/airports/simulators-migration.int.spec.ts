import { sql, type PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20261230_005838_simulators'
import { resetDatabase, testPayload } from '../courseware/helpers'

/**
 * The migration that creates the simulators, run over the test database. It is run inside a
 * transaction that is rolled back, so that the schema the other tests use is untouched, whatever
 * later migrations have added to it.
 */

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

const ROLLED_BACK = new Error('rolled back')

describe('the migration that creates the simulators', () => {
  it('leaves the four simulators, in order', async () => {
    const adapter = payload.db as unknown as PostgresAdapter
    let rows: Record<string, unknown>[] = []
    await adapter.drizzle
      .transaction(async (db) => {
        const args = { db: db as never, payload, req: {} as PayloadRequest }
        await migration.down(args)
        await migration.up(args)
        const found = await db.execute(
          sql`select "name", "short_name", "slug", "order", "retired"
              from "simulators" order by "order"`,
        )
        rows = found.rows
        throw ROLLED_BACK
      })
      .catch((error) => {
        if (error !== ROLLED_BACK) throw error
      })

    expect(
      rows.map((row) => [row.name, row.short_name, row.slug, Number(row.order), row.retired]),
    ).toEqual([
      ['Microsoft Flight Simulator 2024', 'MSFS 2024', 'msfs-2024', 1, false],
      ['Microsoft Flight Simulator 2020', 'MSFS 2020', 'msfs-2020', 2, false],
      ['X-Plane 12', 'XP12', 'x-plane-12', 3, false],
      ['X-Plane 11', 'XP11', 'x-plane-11', 4, false],
    ])
  })
})
