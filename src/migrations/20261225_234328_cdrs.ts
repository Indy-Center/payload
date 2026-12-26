import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "cdrs" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"code" varchar NOT NULL,
  	"origin" varchar NOT NULL,
  	"destination" varchar NOT NULL,
  	"departure_fix" varchar,
  	"route_string" varchar NOT NULL,
  	"departure_center" varchar,
  	"arrival_center" varchar,
  	"traversed_centers" varchar,
  	"coordination_required" boolean DEFAULT false NOT NULL,
  	"play" varchar,
  	"nav_equipment" numeric,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "cdrs_id" uuid;
  CREATE UNIQUE INDEX "cdrs_code_idx" ON "cdrs" USING btree ("code");
  CREATE INDEX "cdrs_origin_idx" ON "cdrs" USING btree ("origin");
  CREATE INDEX "cdrs_destination_idx" ON "cdrs" USING btree ("destination");
  CREATE INDEX "cdrs_updated_at_idx" ON "cdrs" USING btree ("updated_at");
  CREATE INDEX "cdrs_created_at_idx" ON "cdrs" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_cdrs_fk" FOREIGN KEY ("cdrs_id") REFERENCES "public"."cdrs"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_cdrs_id_idx" ON "payload_locked_documents_rels" USING btree ("cdrs_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "cdrs" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "cdrs" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_cdrs_fk";
  
  DROP INDEX "payload_locked_documents_rels_cdrs_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "cdrs_id";`)
}
