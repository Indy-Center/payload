import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_routes_nav_requirements_criteria" AS ENUM('rnav-departure', 'rnav-arrival', 'point-to-point');
  CREATE TYPE "public"."enum_routes_source" AS ENUM('adar', 'rmt', 'manual');
  CREATE TABLE "routes_nav_requirements" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"criteria" "enum_routes_nav_requirements_criteria" NOT NULL,
  	"priority" numeric
  );
  
  CREATE TABLE "routes" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"source" "enum_routes_source" DEFAULT 'manual' NOT NULL,
  	"adar_id" varchar,
  	"public_id" varchar,
  	"route_string" varchar NOT NULL,
  	"lower_altitude" numeric DEFAULT 0 NOT NULL,
  	"upper_altitude" numeric DEFAULT 99900 NOT NULL,
  	"order" numeric,
  	"auto_route_limit" numeric,
  	"faa_comment" varchar,
  	"admin_comment" varchar,
  	"event_name" varchar,
  	"event_start" timestamp(3) with time zone,
  	"event_end" timestamp(3) with time zone,
  	"edited_since_upload" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "routes_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"airports_id" uuid,
  	"aircraft_classes_id" uuid
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "routes_id" uuid;
  ALTER TABLE "routes_nav_requirements" ADD CONSTRAINT "routes_nav_requirements_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."routes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "routes_rels" ADD CONSTRAINT "routes_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."routes"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "routes_rels" ADD CONSTRAINT "routes_rels_airports_fk" FOREIGN KEY ("airports_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "routes_rels" ADD CONSTRAINT "routes_rels_aircraft_classes_fk" FOREIGN KEY ("aircraft_classes_id") REFERENCES "public"."aircraft_classes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "routes_nav_requirements_order_idx" ON "routes_nav_requirements" USING btree ("_order");
  CREATE INDEX "routes_nav_requirements_parent_id_idx" ON "routes_nav_requirements" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "routes_adar_id_idx" ON "routes" USING btree ("adar_id");
  CREATE UNIQUE INDEX "routes_public_id_idx" ON "routes" USING btree ("public_id");
  CREATE INDEX "routes_updated_at_idx" ON "routes" USING btree ("updated_at");
  CREATE INDEX "routes_created_at_idx" ON "routes" USING btree ("created_at");
  CREATE INDEX "routes_rels_order_idx" ON "routes_rels" USING btree ("order");
  CREATE INDEX "routes_rels_parent_idx" ON "routes_rels" USING btree ("parent_id");
  CREATE INDEX "routes_rels_path_idx" ON "routes_rels" USING btree ("path");
  CREATE INDEX "routes_rels_airports_id_idx" ON "routes_rels" USING btree ("airports_id");
  CREATE INDEX "routes_rels_aircraft_classes_id_idx" ON "routes_rels" USING btree ("aircraft_classes_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_routes_fk" FOREIGN KEY ("routes_id") REFERENCES "public"."routes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_routes_id_idx" ON "payload_locked_documents_rels" USING btree ("routes_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "routes_nav_requirements" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "routes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "routes_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "routes_nav_requirements" CASCADE;
  DROP TABLE "routes" CASCADE;
  DROP TABLE "routes_rels" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_routes_fk";
  
  DROP INDEX "payload_locked_documents_rels_routes_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "routes_id";
  DROP TYPE "public"."enum_routes_nav_requirements_criteria";
  DROP TYPE "public"."enum_routes_source";`)
}
