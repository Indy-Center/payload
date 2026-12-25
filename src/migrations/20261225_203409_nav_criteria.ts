import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_nav_criteria_qualification_join" AS ENUM('all', 'any');
  CREATE TABLE "nav_criteria_qualifications" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"nav_class" varchar,
  	"phase" varchar,
  	"level" numeric,
  	"method" varchar
  );
  
  CREATE TABLE "nav_criteria" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"eram_id" varchar NOT NULL,
  	"group" varchar,
  	"qualification_join" "enum_nav_criteria_qualification_join",
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "nav_criteria_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "nav_criteria_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "ierrcriteria_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "ierrcriteria_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "ierrcriteria_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "ierrcriteria_uploaded_by_id" uuid;
  ALTER TABLE "nav_criteria_qualifications" ADD CONSTRAINT "nav_criteria_qualifications_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."nav_criteria"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "nav_criteria_texts" ADD CONSTRAINT "nav_criteria_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."nav_criteria"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "nav_criteria_qualifications_order_idx" ON "nav_criteria_qualifications" USING btree ("_order");
  CREATE INDEX "nav_criteria_qualifications_parent_id_idx" ON "nav_criteria_qualifications" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "nav_criteria_eram_id_idx" ON "nav_criteria" USING btree ("eram_id");
  CREATE INDEX "nav_criteria_updated_at_idx" ON "nav_criteria" USING btree ("updated_at");
  CREATE INDEX "nav_criteria_created_at_idx" ON "nav_criteria" USING btree ("created_at");
  CREATE INDEX "nav_criteria_texts_order_parent" ON "nav_criteria_texts" USING btree ("order","parent_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_nav_criteria_fk" FOREIGN KEY ("nav_criteria_id") REFERENCES "public"."nav_criteria"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_ierrcriteria_uploaded_by_id_users_id_fk" FOREIGN KEY ("ierrcriteria_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_nav_criteria_id_idx" ON "payload_locked_documents_rels" USING btree ("nav_criteria_id");
  CREATE INDEX "adaptation_data_ierrcriteria_ierrcriteria_uploaded_by_idx" ON "adaptation_data" USING btree ("ierrcriteria_uploaded_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "nav_criteria_qualifications" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "nav_criteria" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "nav_criteria_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "nav_criteria_qualifications" CASCADE;
  DROP TABLE "nav_criteria" CASCADE;
  DROP TABLE "nav_criteria_texts" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_nav_criteria_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_ierrcriteria_uploaded_by_id_users_id_fk";
  
  DROP INDEX "payload_locked_documents_rels_nav_criteria_id_idx";
  DROP INDEX "adaptation_data_ierrcriteria_ierrcriteria_uploaded_by_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "nav_criteria_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "ierrcriteria_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "ierrcriteria_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "ierrcriteria_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "ierrcriteria_uploaded_by_id";
  DROP TYPE "public"."enum_nav_criteria_qualification_join";`)
}
