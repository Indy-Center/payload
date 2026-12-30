import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A scenario event may be tied to an aircraft of its scenario's ATCTrainer scenario (decision
 * 0081). Existing events are tied to none, and keep what was typed.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "scenarios_events" ADD COLUMN "aircraft" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "scenarios_events" DROP COLUMN "aircraft";`)
}
