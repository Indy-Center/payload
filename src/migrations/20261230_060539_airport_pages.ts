import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_airport_pages_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__airport_pages_v_version_status" AS ENUM('draft', 'published');
  CREATE TABLE "airport_pages" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"airport_id" uuid,
  	"title" varchar,
  	"slug" varchar,
  	"summary" varchar,
  	"body" jsonb,
  	"order" numeric DEFAULT 0,
  	"path" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "enum_airport_pages_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "_airport_pages_v" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"parent_id" uuid,
  	"version_airport_id" uuid,
  	"version_title" varchar,
  	"version_slug" varchar,
  	"version_summary" varchar,
  	"version_body" jsonb,
  	"version_order" numeric DEFAULT 0,
  	"version_path" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__airport_pages_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "airport_pages_id" uuid;
  ALTER TABLE "airport_pages" ADD CONSTRAINT "airport_pages_airport_id_airports_id_fk" FOREIGN KEY ("airport_id") REFERENCES "public"."airports"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_airport_pages_v" ADD CONSTRAINT "_airport_pages_v_parent_id_airport_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."airport_pages"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_airport_pages_v" ADD CONSTRAINT "_airport_pages_v_version_airport_id_airports_id_fk" FOREIGN KEY ("version_airport_id") REFERENCES "public"."airports"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "airport_pages_airport_idx" ON "airport_pages" USING btree ("airport_id");
  CREATE INDEX "airport_pages_updated_at_idx" ON "airport_pages" USING btree ("updated_at");
  CREATE INDEX "airport_pages_created_at_idx" ON "airport_pages" USING btree ("created_at");
  CREATE INDEX "airport_pages__status_idx" ON "airport_pages" USING btree ("_status");
  CREATE INDEX "_airport_pages_v_parent_idx" ON "_airport_pages_v" USING btree ("parent_id");
  CREATE INDEX "_airport_pages_v_version_version_airport_idx" ON "_airport_pages_v" USING btree ("version_airport_id");
  CREATE INDEX "_airport_pages_v_version_version_updated_at_idx" ON "_airport_pages_v" USING btree ("version_updated_at");
  CREATE INDEX "_airport_pages_v_version_version_created_at_idx" ON "_airport_pages_v" USING btree ("version_created_at");
  CREATE INDEX "_airport_pages_v_version_version__status_idx" ON "_airport_pages_v" USING btree ("version__status");
  CREATE INDEX "_airport_pages_v_created_at_idx" ON "_airport_pages_v" USING btree ("created_at");
  CREATE INDEX "_airport_pages_v_updated_at_idx" ON "_airport_pages_v" USING btree ("updated_at");
  CREATE INDEX "_airport_pages_v_latest_idx" ON "_airport_pages_v" USING btree ("latest");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_airport_pages_fk" FOREIGN KEY ("airport_pages_id") REFERENCES "public"."airport_pages"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_airport_pages_id_idx" ON "payload_locked_documents_rels" USING btree ("airport_pages_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "airport_pages" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_airport_pages_v" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "airport_pages" CASCADE;
  DROP TABLE "_airport_pages_v" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_airport_pages_fk";
  
  DROP INDEX "payload_locked_documents_rels_airport_pages_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "airport_pages_id";
  DROP TYPE "public"."enum_airport_pages_status";
  DROP TYPE "public"."enum__airport_pages_v_version_status";`)
}
