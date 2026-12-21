import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_users_roles" ADD VALUE 'routing:editor';
  CREATE TABLE "airports" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"code" varchar,
  	"icao" varchar,
  	"faa" varchar,
  	"iata" varchar,
  	"name" varchar,
  	"state" varchar,
  	"latitude" numeric,
  	"longitude" numeric,
  	"artcc" varchar,
  	"logo_id" uuid,
  	"edited_since_upload" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "airports_id" uuid;
  ALTER TABLE "airports" ADD CONSTRAINT "airports_logo_id_media_id_fk" FOREIGN KEY ("logo_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "airports_code_idx" ON "airports" USING btree ("code");
  CREATE UNIQUE INDEX "airports_icao_idx" ON "airports" USING btree ("icao");
  CREATE UNIQUE INDEX "airports_faa_idx" ON "airports" USING btree ("faa");
  CREATE UNIQUE INDEX "airports_iata_idx" ON "airports" USING btree ("iata");
  CREATE INDEX "airports_logo_idx" ON "airports" USING btree ("logo_id");
  CREATE INDEX "airports_updated_at_idx" ON "airports" USING btree ("updated_at");
  CREATE INDEX "airports_created_at_idx" ON "airports" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_airports_fk" FOREIGN KEY ("airports_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_airports_id_idx" ON "payload_locked_documents_rels" USING btree ("airports_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "airports" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "airports" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_airports_fk";
  
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE text;
  DROP TYPE "public"."enum_users_roles";
  CREATE TYPE "public"."enum_users_roles" AS ENUM('cms:admin', 'training:admin', 'training:lead', 'partners:editor');
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE "public"."enum_users_roles" USING "value"::"public"."enum_users_roles";
  DROP INDEX "payload_locked_documents_rels_airports_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "airports_id";`)
}
