import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A scenario event may hold flight plan details an author typed, for an aircraft vNAS gives no
 * flight plan (decision 0081). Existing events have none.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_scenarios_events_flight_plan_rules" AS ENUM('vfr', 'ifr');
  ALTER TABLE "scenarios_events" ADD COLUMN "flight_plan_rules" "enum_scenarios_events_flight_plan_rules";
  ALTER TABLE "scenarios_events" ADD COLUMN "flight_plan_destination" varchar;
  ALTER TABLE "scenarios_events" ADD COLUMN "flight_plan_altitude" numeric;
  ALTER TABLE "scenarios_events" ADD COLUMN "flight_plan_route" varchar;
  ALTER TABLE "scenarios_events" ADD COLUMN "flight_plan_remarks" varchar;`)
}

/** The details typed are lost. */
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "scenarios_events" DROP COLUMN "flight_plan_rules";
  ALTER TABLE "scenarios_events" DROP COLUMN "flight_plan_destination";
  ALTER TABLE "scenarios_events" DROP COLUMN "flight_plan_altitude";
  ALTER TABLE "scenarios_events" DROP COLUMN "flight_plan_route";
  ALTER TABLE "scenarios_events" DROP COLUMN "flight_plan_remarks";
  DROP TYPE "public"."enum_scenarios_events_flight_plan_rules";`)
}
