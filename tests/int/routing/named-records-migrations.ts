import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'
import * as facilities from '@/migrations/20270101_065447_class_and_criteria_facilities'
import * as adarRecords from '@/migrations/20270101_080012_adar_named_records'
import * as adrRecords from '@/migrations/20270101_084159_adr_named_records'
import * as adarFields from '@/migrations/20270101_091913_adar_other_fields'
import * as routeCenters from '@/migrations/20270101_120520_route_centers'
import * as centerReleases from '@/migrations/20270101_143237_center_releases'
import * as criteriaFields from '@/migrations/20270101_175831_nav_criteria_other_fields'

/**
 * The migrations that store ERAM's records as the files have them, and each and its release for its
 * center, in the order they run.
 */
const MIGRATIONS = [
  facilities,
  adarRecords,
  adrRecords,
  adarFields,
  routeCenters,
  centerReleases,
  criteriaFields,
]

const args = (payload: Payload) => ({
  db: (payload.db as unknown as PostgresAdapter).drizzle,
  payload,
  req: {} as PayloadRequest,
})

/** Puts the tables back as they were before the first of them. */
export async function allDown(payload: Payload) {
  for (const { down } of [...MIGRATIONS].reverse()) await down(args(payload))
}

/** Runs each in turn, or those after the first `applied` of them. */
export async function allUp(payload: Payload, applied = 0) {
  for (const { up } of MIGRATIONS.slice(applied)) await up(args(payload))
}

/**
 * Runs each in turn until one stops, as a start of the CMS does: those before it stay applied. Says
 * how many did, and what the one that stopped said.
 */
export async function upUntilStopped(payload: Payload) {
  for (const [applied, { up }] of MIGRATIONS.entries()) {
    try {
      await up(args(payload))
    } catch (error) {
      return { applied, said: (error as Error).message }
    }
  }
  return { applied: MIGRATIONS.length, said: null }
}
