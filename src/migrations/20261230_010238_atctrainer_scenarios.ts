import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_atctrainer_scenarios_aircraft_difficulty" AS ENUM('easy', 'medium', 'hard');
  CREATE TABLE "atctrainer_scenarios_aircraft" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"vnas_id" varchar NOT NULL,
  	"callsign" varchar NOT NULL,
  	"aircraft_type" varchar NOT NULL,
  	"difficulty" "enum_atctrainer_scenarios_aircraft_difficulty" NOT NULL,
  	"start" jsonb,
  	"preset_commands" jsonb,
  	"flight_plan" jsonb,
  	"removed" boolean DEFAULT false
  );
  
  CREATE TABLE "atctrainer_scenarios" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"airport_code" varchar,
  	"student_position_id" uuid,
  	"minimum_rating" varchar,
  	"airport_id" uuid,
  	"student_position_vnas_id" varchar NOT NULL,
  	"vnas_id" varchar NOT NULL,
  	"removed" boolean DEFAULT false,
  	"raw" jsonb,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "atctrainer_scenarios_id" uuid;
  ALTER TABLE "atctrainer_scenarios_aircraft" ADD CONSTRAINT "atctrainer_scenarios_aircraft_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."atctrainer_scenarios"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "atctrainer_scenarios" ADD CONSTRAINT "atctrainer_scenarios_student_position_id_positions_id_fk" FOREIGN KEY ("student_position_id") REFERENCES "public"."positions"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "atctrainer_scenarios" ADD CONSTRAINT "atctrainer_scenarios_airport_id_airports_id_fk" FOREIGN KEY ("airport_id") REFERENCES "public"."airports"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "atctrainer_scenarios_aircraft_order_idx" ON "atctrainer_scenarios_aircraft" USING btree ("_order");
  CREATE INDEX "atctrainer_scenarios_aircraft_parent_id_idx" ON "atctrainer_scenarios_aircraft" USING btree ("_parent_id");
  CREATE INDEX "atctrainer_scenarios_student_position_idx" ON "atctrainer_scenarios" USING btree ("student_position_id");
  CREATE INDEX "atctrainer_scenarios_airport_idx" ON "atctrainer_scenarios" USING btree ("airport_id");
  CREATE UNIQUE INDEX "atctrainer_scenarios_vnas_id_idx" ON "atctrainer_scenarios" USING btree ("vnas_id");
  CREATE INDEX "atctrainer_scenarios_removed_idx" ON "atctrainer_scenarios" USING btree ("removed");
  CREATE INDEX "atctrainer_scenarios_updated_at_idx" ON "atctrainer_scenarios" USING btree ("updated_at");
  CREATE INDEX "atctrainer_scenarios_created_at_idx" ON "atctrainer_scenarios" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_atctrainer_scenarios_fk" FOREIGN KEY ("atctrainer_scenarios_id") REFERENCES "public"."atctrainer_scenarios"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_atctrainer_scenarios_id_idx" ON "payload_locked_documents_rels" USING btree ("atctrainer_scenarios_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // The lock table's link goes first: dropping the scenarios with CASCADE takes its foreign key, and
  // the generated order then fails on dropping it again.
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_atctrainer_scenarios_fk";
  DROP INDEX "payload_locked_documents_rels_atctrainer_scenarios_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "atctrainer_scenarios_id";
   ALTER TABLE "atctrainer_scenarios_aircraft" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "atctrainer_scenarios" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "atctrainer_scenarios_aircraft" CASCADE;
  DROP TABLE "atctrainer_scenarios" CASCADE;
  DROP TYPE "public"."enum_atctrainer_scenarios_aircraft_difficulty";`)
}
