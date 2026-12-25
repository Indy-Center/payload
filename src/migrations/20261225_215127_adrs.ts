import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_adrs_nav_requirements_criteria" AS ENUM('rnav-departure', 'rnav-arrival', 'point-to-point');
  CREATE TYPE "public"."enum_adrs_transition_fixes_kind" AS ENUM('explicit', 'implicit', 'append');
  CREATE TYPE "public"."enum_adrs_crossing_lines_applicability" AS ENUM('direct', 'adapted', 'direct-or-adapted');
  CREATE TYPE "public"."enum_adrs_crossing_lines_route_list_kind" AS ENUM('required', 'prohibited');
  CREATE TABLE "adrs_nav_requirements" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"criteria" "enum_adrs_nav_requirements_criteria" NOT NULL,
  	"priority" numeric
  );
  
  CREATE TABLE "adrs_transition_fixes" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix" varchar,
  	"region" varchar,
  	"kind" "enum_adrs_transition_fixes_kind",
  	"index" numeric,
  	"procedure" varchar
  );
  
  CREATE TABLE "adrs_crossing_lines_route_list" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"type" varchar,
  	"route_id" varchar
  );
  
  CREATE TABLE "adrs_crossing_lines_points" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"latitude" numeric,
  	"longitude" numeric
  );
  
  CREATE TABLE "adrs_crossing_lines" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"line_id" varchar,
  	"transition_fix" varchar,
  	"region" varchar,
  	"distance" numeric,
  	"lower_altitude" numeric,
  	"upper_altitude" numeric,
  	"applicability" "enum_adrs_crossing_lines_applicability",
  	"prefers_line" boolean,
  	"route_list_kind" "enum_adrs_crossing_lines_route_list_kind"
  );
  
  CREATE TABLE "adrs" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"adr_id" varchar NOT NULL,
  	"route_string" varchar,
  	"silent_route_string" varchar,
  	"clearance_text" varchar,
  	"procedure" varchar,
  	"lower_altitude" numeric NOT NULL,
  	"upper_altitude" numeric NOT NULL,
  	"order" numeric NOT NULL,
  	"auto_route_limit" numeric,
  	"protected_area_overwrite" varchar,
  	"faa_comment" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "adrs_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "adrs_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"airports_id" uuid,
  	"aircraft_classes_id" uuid
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "adrs_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_uploaded_by_id" uuid;
  ALTER TABLE "adrs_nav_requirements" ADD CONSTRAINT "adrs_nav_requirements_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_transition_fixes" ADD CONSTRAINT "adrs_transition_fixes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_crossing_lines_route_list" ADD CONSTRAINT "adrs_crossing_lines_route_list_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs_crossing_lines"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_crossing_lines_points" ADD CONSTRAINT "adrs_crossing_lines_points_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs_crossing_lines"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_crossing_lines" ADD CONSTRAINT "adrs_crossing_lines_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_texts" ADD CONSTRAINT "adrs_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_rels" ADD CONSTRAINT "adrs_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_rels" ADD CONSTRAINT "adrs_rels_airports_fk" FOREIGN KEY ("airports_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adrs_rels" ADD CONSTRAINT "adrs_rels_aircraft_classes_fk" FOREIGN KEY ("aircraft_classes_id") REFERENCES "public"."aircraft_classes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "adrs_nav_requirements_order_idx" ON "adrs_nav_requirements" USING btree ("_order");
  CREATE INDEX "adrs_nav_requirements_parent_id_idx" ON "adrs_nav_requirements" USING btree ("_parent_id");
  CREATE INDEX "adrs_transition_fixes_order_idx" ON "adrs_transition_fixes" USING btree ("_order");
  CREATE INDEX "adrs_transition_fixes_parent_id_idx" ON "adrs_transition_fixes" USING btree ("_parent_id");
  CREATE INDEX "adrs_crossing_lines_route_list_order_idx" ON "adrs_crossing_lines_route_list" USING btree ("_order");
  CREATE INDEX "adrs_crossing_lines_route_list_parent_id_idx" ON "adrs_crossing_lines_route_list" USING btree ("_parent_id");
  CREATE INDEX "adrs_crossing_lines_points_order_idx" ON "adrs_crossing_lines_points" USING btree ("_order");
  CREATE INDEX "adrs_crossing_lines_points_parent_id_idx" ON "adrs_crossing_lines_points" USING btree ("_parent_id");
  CREATE INDEX "adrs_crossing_lines_order_idx" ON "adrs_crossing_lines" USING btree ("_order");
  CREATE INDEX "adrs_crossing_lines_parent_id_idx" ON "adrs_crossing_lines" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "adrs_adr_id_idx" ON "adrs" USING btree ("adr_id");
  CREATE INDEX "adrs_updated_at_idx" ON "adrs" USING btree ("updated_at");
  CREATE INDEX "adrs_created_at_idx" ON "adrs" USING btree ("created_at");
  CREATE INDEX "adrs_texts_order_parent" ON "adrs_texts" USING btree ("order","parent_id");
  CREATE INDEX "adrs_rels_order_idx" ON "adrs_rels" USING btree ("order");
  CREATE INDEX "adrs_rels_parent_idx" ON "adrs_rels" USING btree ("parent_id");
  CREATE INDEX "adrs_rels_path_idx" ON "adrs_rels" USING btree ("path");
  CREATE INDEX "adrs_rels_airports_id_idx" ON "adrs_rels" USING btree ("airports_id");
  CREATE INDEX "adrs_rels_aircraft_classes_id_idx" ON "adrs_rels" USING btree ("aircraft_classes_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_adrs_fk" FOREIGN KEY ("adrs_id") REFERENCES "public"."adrs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_adr_uploaded_by_id_users_id_fk" FOREIGN KEY ("adr_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_adrs_id_idx" ON "payload_locked_documents_rels" USING btree ("adrs_id");
  CREATE INDEX "adaptation_data_adr_adr_uploaded_by_idx" ON "adaptation_data" USING btree ("adr_uploaded_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adrs_nav_requirements" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_transition_fixes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_crossing_lines_route_list" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_crossing_lines_points" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_crossing_lines" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_texts" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adrs_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "adrs_nav_requirements" CASCADE;
  DROP TABLE "adrs_transition_fixes" CASCADE;
  DROP TABLE "adrs_crossing_lines_route_list" CASCADE;
  DROP TABLE "adrs_crossing_lines_points" CASCADE;
  DROP TABLE "adrs_crossing_lines" CASCADE;
  DROP TABLE "adrs" CASCADE;
  DROP TABLE "adrs_texts" CASCADE;
  DROP TABLE "adrs_rels" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_adrs_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_adr_uploaded_by_id_users_id_fk";
  
  DROP INDEX "payload_locked_documents_rels_adrs_id_idx";
  DROP INDEX "adaptation_data_adr_adr_uploaded_by_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "adrs_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_uploaded_by_id";
  DROP TYPE "public"."enum_adrs_nav_requirements_criteria";
  DROP TYPE "public"."enum_adrs_transition_fixes_kind";
  DROP TYPE "public"."enum_adrs_crossing_lines_applicability";
  DROP TYPE "public"."enum_adrs_crossing_lines_route_list_kind";`)
}
