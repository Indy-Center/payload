import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** The Revisions collection, a book's publications, with no rows. */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "book_revisions" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"book_id" uuid NOT NULL,
  	"number" numeric NOT NULL,
  	"published_at" timestamp(3) with time zone NOT NULL,
  	"published_by_id" uuid,
  	"approved_by" varchar,
  	"note" varchar,
  	"document" jsonb NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "book_revisions_id" uuid;
  ALTER TABLE "book_revisions" ADD CONSTRAINT "book_revisions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "book_revisions" ADD CONSTRAINT "book_revisions_published_by_id_users_id_fk" FOREIGN KEY ("published_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "book_revisions_book_idx" ON "book_revisions" USING btree ("book_id");
  CREATE INDEX "book_revisions_published_by_idx" ON "book_revisions" USING btree ("published_by_id");
  CREATE INDEX "book_revisions_updated_at_idx" ON "book_revisions" USING btree ("updated_at");
  CREATE INDEX "book_revisions_created_at_idx" ON "book_revisions" USING btree ("created_at");
  CREATE UNIQUE INDEX "book_number_idx" ON "book_revisions" USING btree ("book_id","number");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_book_revisions_fk" FOREIGN KEY ("book_revisions_id") REFERENCES "public"."book_revisions"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_book_revisions_id_idx" ON "payload_locked_documents_rels" USING btree ("book_revisions_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "book_revisions" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "book_revisions" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_book_revisions_fk";
  
  DROP INDEX "payload_locked_documents_rels_book_revisions_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "book_revisions_id";`)
}
