import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "optional_courses" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"description" varchar,
  	"url" varchar NOT NULL,
  	"minimum_id" uuid,
  	"minimum_set" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "optional_courses_id" uuid;
  ALTER TABLE "optional_courses" ADD CONSTRAINT "optional_courses_minimum_id_credentials_id_fk" FOREIGN KEY ("minimum_id") REFERENCES "public"."credentials"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "optional_courses_minimum_idx" ON "optional_courses" USING btree ("minimum_id");
  CREATE INDEX "optional_courses_updated_at_idx" ON "optional_courses" USING btree ("updated_at");
  CREATE INDEX "optional_courses_created_at_idx" ON "optional_courses" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_optional_courses_fk" FOREIGN KEY ("optional_courses_id") REFERENCES "public"."optional_courses"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_optional_courses_id_idx" ON "payload_locked_documents_rels" USING btree ("optional_courses_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "optional_courses" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "optional_courses" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_optional_courses_fk";
  
  DROP INDEX "payload_locked_documents_rels_optional_courses_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "optional_courses_id";`)
}
