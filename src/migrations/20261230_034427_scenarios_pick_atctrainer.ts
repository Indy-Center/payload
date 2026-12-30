import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A scenario picks an ATCTrainer scenario (decision 0081). Drops a column: `atctrainer`, the typed
 * link or id, and what it held. Existing scenarios keep everything else and get no pick; they are
 * linked by hand.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "scenarios" ALTER COLUMN "airport" DROP NOT NULL;
  ALTER TABLE "scenarios" ADD COLUMN "atctrainer_scenario_id" uuid;
  ALTER TABLE "scenarios" ADD CONSTRAINT "scenarios_atctrainer_scenario_id_atctrainer_scenarios_id_fk" FOREIGN KEY ("atctrainer_scenario_id") REFERENCES "public"."atctrainer_scenarios"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "scenarios_atctrainer_scenario_idx" ON "scenarios" USING btree ("atctrainer_scenario_id");
  ALTER TABLE "scenarios" DROP COLUMN "atctrainer";`)
}

/** The `atctrainer` column comes back empty; the picks are lost. An airport left unset is ''. */
export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "scenarios" DROP CONSTRAINT "scenarios_atctrainer_scenario_id_atctrainer_scenarios_id_fk";
  
  DROP INDEX "scenarios_atctrainer_scenario_idx";
  UPDATE "scenarios" SET "airport" = '' WHERE "airport" IS NULL;
  ALTER TABLE "scenarios" ALTER COLUMN "airport" SET NOT NULL;
  ALTER TABLE "scenarios" ADD COLUMN "atctrainer" varchar;
  ALTER TABLE "scenarios" DROP COLUMN "atctrainer_scenario_id";`)
}
