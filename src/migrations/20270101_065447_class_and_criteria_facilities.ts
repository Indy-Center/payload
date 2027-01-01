import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Aircraft classes and navigation criteria are keyed by the facility that owns them too, and a class
 * keeps every filter of its file. The criteria stored before are all ZID's. A class was stored
 * without its facility: one whose code starts NAT is national, and the rest have none until the next
 * ACCriteria.xml upload says whose they are. All of them were defined, by a file or an editor.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_aircraft_classes_engine_types" AS ENUM('P', 'T', 'J');
  CREATE TYPE "public"."enum_aircraft_classes_performance_climb_descent_indicator" AS ENUM('CLIMB', 'DESCENT');
  CREATE TABLE "aircraft_classes_engine_types" (
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"value" "enum_aircraft_classes_engine_types",
  	"id" uuid PRIMARY KEY NOT NULL
  );
  
  DROP INDEX "aircraft_classes_code_idx";
  DROP INDEX "nav_criteria_eram_id_idx";
  ALTER TABLE "aircraft_classes" ADD COLUMN "facility" varchar;
  UPDATE "aircraft_classes" SET "facility" = 'NAT' WHERE "code" LIKE 'NAT%';
  ALTER TABLE "aircraft_classes" ALTER COLUMN "facility" SET DEFAULT 'ZID';
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_climb_descent_indicator" "enum_aircraft_classes_performance_climb_descent_indicator";
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_reference_altitude" numeric;
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_min_altitude_rate" numeric;
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_max_altitude_rate" numeric;
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_min_speed_tas" numeric;
  ALTER TABLE "aircraft_classes" ADD COLUMN "performance_max_speed_tas" numeric;
  ALTER TABLE "aircraft_classes" ADD COLUMN "defined" boolean DEFAULT true;
  ALTER TABLE "nav_criteria" ADD COLUMN "facility" varchar DEFAULT 'ZID' NOT NULL;
  ALTER TABLE "nav_criteria" ALTER COLUMN "facility" DROP DEFAULT;
  ALTER TABLE "nav_criteria" ADD COLUMN "defined" boolean DEFAULT true;
  ALTER TABLE "aircraft_classes_engine_types" ADD CONSTRAINT "aircraft_classes_engine_types_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."aircraft_classes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "aircraft_classes_engine_types_order_idx" ON "aircraft_classes_engine_types" USING btree ("order");
  CREATE INDEX "aircraft_classes_engine_types_parent_idx" ON "aircraft_classes_engine_types" USING btree ("parent_id");
  CREATE INDEX "aircraft_classes_facility_idx" ON "aircraft_classes" USING btree ("facility");
  CREATE UNIQUE INDEX "facility_code_idx" ON "aircraft_classes" USING btree ("facility","code");
  CREATE INDEX "nav_criteria_facility_idx" ON "nav_criteria" USING btree ("facility");
  CREATE UNIQUE INDEX "facility_eramId_idx" ON "nav_criteria" USING btree ("facility","eram_id");
  CREATE INDEX "aircraft_classes_code_idx" ON "aircraft_classes" USING btree ("code");
  CREATE INDEX "nav_criteria_eram_id_idx" ON "nav_criteria" USING btree ("eram_id");`)
}

/**
 * Only ZID's criteria were held before, so the others' go. Classes stay: two facilities' of one code
 * stop this, for a person to settle.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DELETE FROM "nav_criteria" WHERE "facility" <> 'ZID';
  ALTER TABLE "aircraft_classes_engine_types" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "aircraft_classes_engine_types" CASCADE;
  DROP INDEX "aircraft_classes_facility_idx";
  DROP INDEX "facility_code_idx";
  DROP INDEX "nav_criteria_facility_idx";
  DROP INDEX "facility_eramId_idx";
  DROP INDEX "aircraft_classes_code_idx";
  DROP INDEX "nav_criteria_eram_id_idx";
  CREATE UNIQUE INDEX "aircraft_classes_code_idx" ON "aircraft_classes" USING btree ("code");
  CREATE UNIQUE INDEX "nav_criteria_eram_id_idx" ON "nav_criteria" USING btree ("eram_id");
  ALTER TABLE "aircraft_classes" DROP COLUMN "facility";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_climb_descent_indicator";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_reference_altitude";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_min_altitude_rate";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_max_altitude_rate";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_min_speed_tas";
  ALTER TABLE "aircraft_classes" DROP COLUMN "performance_max_speed_tas";
  ALTER TABLE "aircraft_classes" DROP COLUMN "defined";
  ALTER TABLE "nav_criteria" DROP COLUMN "facility";
  ALTER TABLE "nav_criteria" DROP COLUMN "defined";
  DROP TYPE "public"."enum_aircraft_classes_engine_types";
  DROP TYPE "public"."enum_aircraft_classes_performance_climb_descent_indicator";`)
}
