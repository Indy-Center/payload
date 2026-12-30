import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** The Book pages collection, with no rows. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "book_pages" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"book_id" uuid NOT NULL,
  	"parent_id" uuid,
  	"title" varchar NOT NULL,
  	"slug" varchar,
  	"summary" varchar,
  	"body" jsonb,
  	"order" numeric DEFAULT 0 NOT NULL,
  	"path" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "book_pages_id" uuid;
  ALTER TABLE "book_pages" ADD CONSTRAINT "book_pages_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "book_pages" ADD CONSTRAINT "book_pages_parent_id_book_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."book_pages"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "book_pages_book_idx" ON "book_pages" USING btree ("book_id");
  CREATE INDEX "book_pages_parent_idx" ON "book_pages" USING btree ("parent_id");
  CREATE UNIQUE INDEX "book_pages_path_idx" ON "book_pages" USING btree ("path");
  CREATE INDEX "book_pages_updated_at_idx" ON "book_pages" USING btree ("updated_at");
  CREATE INDEX "book_pages_created_at_idx" ON "book_pages" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_book_pages_fk" FOREIGN KEY ("book_pages_id") REFERENCES "public"."book_pages"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_book_pages_id_idx" ON "payload_locked_documents_rels" USING btree ("book_pages_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "book_pages" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "book_pages" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_book_pages_fk";

  DROP INDEX "payload_locked_documents_rels_book_pages_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "book_pages_id";`)
}
