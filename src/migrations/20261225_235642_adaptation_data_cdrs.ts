import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" ADD COLUMN "cdrs_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "cdrs_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "cdrs_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "cdrs_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_cdrs_uploaded_by_id_users_id_fk" FOREIGN KEY ("cdrs_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_cdrs_cdrs_uploaded_by_idx" ON "adaptation_data" USING btree ("cdrs_uploaded_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_cdrs_uploaded_by_id_users_id_fk";
  
  DROP INDEX "adaptation_data_cdrs_cdrs_uploaded_by_idx";
  ALTER TABLE "adaptation_data" DROP COLUMN "cdrs_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "cdrs_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "cdrs_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "cdrs_uploaded_by_id";`)
}
