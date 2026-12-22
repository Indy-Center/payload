import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "aircraft_classes" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"code" varchar NOT NULL,
  	"label" varchar,
  	"edited_since_upload" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "aircraft_classes_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "aircraft_classes_id" uuid;
  ALTER TABLE "aircraft_classes_texts" ADD CONSTRAINT "aircraft_classes_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."aircraft_classes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "aircraft_classes_code_idx" ON "aircraft_classes" USING btree ("code");
  CREATE INDEX "aircraft_classes_updated_at_idx" ON "aircraft_classes" USING btree ("updated_at");
  CREATE INDEX "aircraft_classes_created_at_idx" ON "aircraft_classes" USING btree ("created_at");
  CREATE INDEX "aircraft_classes_texts_order_parent" ON "aircraft_classes_texts" USING btree ("order","parent_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_aircraft_classes_fk" FOREIGN KEY ("aircraft_classes_id") REFERENCES "public"."aircraft_classes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_aircraft_classes_id_idx" ON "payload_locked_documents_rels" USING btree ("aircraft_classes_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "aircraft_classes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "aircraft_classes_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "aircraft_classes" CASCADE;
  DROP TABLE "aircraft_classes_texts" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_aircraft_classes_fk";
  
  DROP INDEX "payload_locked_documents_rels_aircraft_classes_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "aircraft_classes_id";`)
}
