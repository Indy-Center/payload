import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "fixes" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"fix_id" varchar NOT NULL,
  	"region" varchar,
  	"kind" varchar,
  	"name" varchar,
  	"latitude" numeric,
  	"longitude" numeric,
  	"in_area" boolean,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "airways_fixes" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "airways" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"airway_id" varchar NOT NULL,
  	"lower_altitude" numeric,
  	"upper_altitude" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "departure_procedures_common_route" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "departure_procedures_runway_transition_fixes" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "departure_procedures_airports_runway_transitions" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"transition_id" varchar
  );
  
  CREATE TABLE "departure_procedures_airports" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"airport" varchar
  );
  
  CREATE TABLE "departure_procedures_transitions_fixes" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "departure_procedures_transitions" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"transition_id" varchar
  );
  
  CREATE TABLE "departure_procedures" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"procedure_id" varchar NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "departure_procedures_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "fixes_id" uuid;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "airways_id" uuid;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "departure_procedures_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_uploaded_by_id" uuid;
  ALTER TABLE "airways_fixes" ADD CONSTRAINT "airways_fixes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."airways"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_common_route" ADD CONSTRAINT "departure_procedures_common_route_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_runway_transition_fixes" ADD CONSTRAINT "departure_procedures_runway_transition_fixes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures_airports_runway_transitions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_airports_runway_transitions" ADD CONSTRAINT "departure_procedures_airports_runway_transitions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures_airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_airports" ADD CONSTRAINT "departure_procedures_airports_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_transitions_fixes" ADD CONSTRAINT "departure_procedures_transitions_fixes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures_transitions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_transitions" ADD CONSTRAINT "departure_procedures_transitions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "departure_procedures_texts" ADD CONSTRAINT "departure_procedures_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "fixes_fix_id_idx" ON "fixes" USING btree ("fix_id");
  CREATE INDEX "fixes_updated_at_idx" ON "fixes" USING btree ("updated_at");
  CREATE INDEX "fixes_created_at_idx" ON "fixes" USING btree ("created_at");
  CREATE UNIQUE INDEX "fixId_region_idx" ON "fixes" USING btree ("fix_id","region");
  CREATE INDEX "airways_fixes_order_idx" ON "airways_fixes" USING btree ("_order");
  CREATE INDEX "airways_fixes_parent_id_idx" ON "airways_fixes" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "airways_airway_id_idx" ON "airways" USING btree ("airway_id");
  CREATE INDEX "airways_updated_at_idx" ON "airways" USING btree ("updated_at");
  CREATE INDEX "airways_created_at_idx" ON "airways" USING btree ("created_at");
  CREATE INDEX "departure_procedures_common_route_order_idx" ON "departure_procedures_common_route" USING btree ("_order");
  CREATE INDEX "departure_procedures_common_route_parent_id_idx" ON "departure_procedures_common_route" USING btree ("_parent_id");
  CREATE INDEX "departure_procedures_runway_transition_fixes_order_idx" ON "departure_procedures_runway_transition_fixes" USING btree ("_order");
  CREATE INDEX "departure_procedures_runway_transition_fixes_parent_id_idx" ON "departure_procedures_runway_transition_fixes" USING btree ("_parent_id");
  CREATE INDEX "departure_procedures_airports_runway_transitions_order_idx" ON "departure_procedures_airports_runway_transitions" USING btree ("_order");
  CREATE INDEX "departure_procedures_airports_runway_transitions_parent_id_idx" ON "departure_procedures_airports_runway_transitions" USING btree ("_parent_id");
  CREATE INDEX "departure_procedures_airports_order_idx" ON "departure_procedures_airports" USING btree ("_order");
  CREATE INDEX "departure_procedures_airports_parent_id_idx" ON "departure_procedures_airports" USING btree ("_parent_id");
  CREATE INDEX "departure_procedures_transitions_fixes_order_idx" ON "departure_procedures_transitions_fixes" USING btree ("_order");
  CREATE INDEX "departure_procedures_transitions_fixes_parent_id_idx" ON "departure_procedures_transitions_fixes" USING btree ("_parent_id");
  CREATE INDEX "departure_procedures_transitions_order_idx" ON "departure_procedures_transitions" USING btree ("_order");
  CREATE INDEX "departure_procedures_transitions_parent_id_idx" ON "departure_procedures_transitions" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "departure_procedures_procedure_id_idx" ON "departure_procedures" USING btree ("procedure_id");
  CREATE INDEX "departure_procedures_updated_at_idx" ON "departure_procedures" USING btree ("updated_at");
  CREATE INDEX "departure_procedures_created_at_idx" ON "departure_procedures" USING btree ("created_at");
  CREATE INDEX "departure_procedures_texts_order_parent" ON "departure_procedures_texts" USING btree ("order","parent_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_fixes_fk" FOREIGN KEY ("fixes_id") REFERENCES "public"."fixes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_airways_fk" FOREIGN KEY ("airways_id") REFERENCES "public"."airways"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_departure_procedures_fk" FOREIGN KEY ("departure_procedures_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_dp_uploaded_by_id_users_id_fk" FOREIGN KEY ("dp_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_airway_uploaded_by_id_users_id_fk" FOREIGN KEY ("airway_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_fix_uploaded_by_id_users_id_fk" FOREIGN KEY ("fix_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_fixes_id_idx" ON "payload_locked_documents_rels" USING btree ("fixes_id");
  CREATE INDEX "payload_locked_documents_rels_airways_id_idx" ON "payload_locked_documents_rels" USING btree ("airways_id");
  CREATE INDEX "payload_locked_documents_rels_departure_procedures_id_idx" ON "payload_locked_documents_rels" USING btree ("departure_procedures_id");
  CREATE INDEX "adaptation_data_dp_dp_uploaded_by_idx" ON "adaptation_data" USING btree ("dp_uploaded_by_id");
  CREATE INDEX "adaptation_data_airway_airway_uploaded_by_idx" ON "adaptation_data" USING btree ("airway_uploaded_by_id");
  CREATE INDEX "adaptation_data_fix_fix_uploaded_by_idx" ON "adaptation_data" USING btree ("fix_uploaded_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "fixes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "airways_fixes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "airways" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_common_route" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_runway_transition_fixes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_airports_runway_transitions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_airports" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_transitions_fixes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_transitions" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "departure_procedures_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "fixes" CASCADE;
  DROP TABLE "airways_fixes" CASCADE;
  DROP TABLE "airways" CASCADE;
  DROP TABLE "departure_procedures_common_route" CASCADE;
  DROP TABLE "departure_procedures_runway_transition_fixes" CASCADE;
  DROP TABLE "departure_procedures_airports_runway_transitions" CASCADE;
  DROP TABLE "departure_procedures_airports" CASCADE;
  DROP TABLE "departure_procedures_transitions_fixes" CASCADE;
  DROP TABLE "departure_procedures_transitions" CASCADE;
  DROP TABLE "departure_procedures" CASCADE;
  DROP TABLE "departure_procedures_texts" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_fixes_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_airways_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_departure_procedures_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_dp_uploaded_by_id_users_id_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_airway_uploaded_by_id_users_id_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_fix_uploaded_by_id_users_id_fk";
  
  DROP INDEX "payload_locked_documents_rels_fixes_id_idx";
  DROP INDEX "payload_locked_documents_rels_airways_id_idx";
  DROP INDEX "payload_locked_documents_rels_departure_procedures_id_idx";
  DROP INDEX "adaptation_data_dp_dp_uploaded_by_idx";
  DROP INDEX "adaptation_data_airway_airway_uploaded_by_idx";
  DROP INDEX "adaptation_data_fix_fix_uploaded_by_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "fixes_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "airways_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "departure_procedures_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_uploaded_by_id";`)
}
