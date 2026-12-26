import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * The adaptation data records each thing the NASR bundle supplies on its own: fixes, airways,
 * departure procedures and arrival procedures each take the bundle's group, whose values are
 * copied to all four before it goes. The CDRs' group is as it was.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_nasr_uploaded_by_id_users_id_fk";

  DROP INDEX "adaptation_data_nasr_nasr_uploaded_by_idx";
  ALTER TABLE "adaptation_data" ADD COLUMN "fixes_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fixes_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fixes_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "fixes_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "airways_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airways_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airways_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "airways_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "departure_procedures_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "departure_procedures_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "departure_procedures_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "departure_procedures_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "arrival_procedures_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "arrival_procedures_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "arrival_procedures_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "arrival_procedures_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_fixes_uploaded_by_id_users_id_fk" FOREIGN KEY ("fixes_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_airways_uploaded_by_id_users_id_fk" FOREIGN KEY ("airways_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_departure_procedures_uploaded_by_id_users_id_fk" FOREIGN KEY ("departure_procedures_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_arrival_procedures_uploaded_by_id_users_id_fk" FOREIGN KEY ("arrival_procedures_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_fixes_fixes_uploaded_by_idx" ON "adaptation_data" USING btree ("fixes_uploaded_by_id");
  CREATE INDEX "adaptation_data_airways_airways_uploaded_by_idx" ON "adaptation_data" USING btree ("airways_uploaded_by_id");
  CREATE INDEX "adaptation_data_departure_procedures_departure_procedure_idx" ON "adaptation_data" USING btree ("departure_procedures_uploaded_by_id");
  CREATE INDEX "adaptation_data_arrival_procedures_arrival_procedures_up_idx" ON "adaptation_data" USING btree ("arrival_procedures_uploaded_by_id");`)
  await db.execute(sql`
   UPDATE "adaptation_data" SET
    "fixes_release_version" = "nasr_release_version",
    "fixes_release_date" = "nasr_release_date",
    "fixes_uploaded_at" = "nasr_uploaded_at",
    "fixes_uploaded_by_id" = "nasr_uploaded_by_id",
    "airways_release_version" = "nasr_release_version",
    "airways_release_date" = "nasr_release_date",
    "airways_uploaded_at" = "nasr_uploaded_at",
    "airways_uploaded_by_id" = "nasr_uploaded_by_id",
    "departure_procedures_release_version" = "nasr_release_version",
    "departure_procedures_release_date" = "nasr_release_date",
    "departure_procedures_uploaded_at" = "nasr_uploaded_at",
    "departure_procedures_uploaded_by_id" = "nasr_uploaded_by_id",
    "arrival_procedures_release_version" = "nasr_release_version",
    "arrival_procedures_release_date" = "nasr_release_date",
    "arrival_procedures_uploaded_at" = "nasr_uploaded_at",
    "arrival_procedures_uploaded_by_id" = "nasr_uploaded_by_id";`)
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP COLUMN "nasr_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_uploaded_by_id";`)
}

/** The bundle's group comes back with what the fixes' group holds. */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_fixes_uploaded_by_id_users_id_fk";

  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_airways_uploaded_by_id_users_id_fk";

  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_departure_procedures_uploaded_by_id_users_id_fk";

  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_arrival_procedures_uploaded_by_id_users_id_fk";

  DROP INDEX "adaptation_data_fixes_fixes_uploaded_by_idx";
  DROP INDEX "adaptation_data_airways_airways_uploaded_by_idx";
  DROP INDEX "adaptation_data_departure_procedures_departure_procedure_idx";
  DROP INDEX "adaptation_data_arrival_procedures_arrival_procedures_up_idx";
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_nasr_uploaded_by_id_users_id_fk" FOREIGN KEY ("nasr_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_nasr_nasr_uploaded_by_idx" ON "adaptation_data" USING btree ("nasr_uploaded_by_id");`)
  await db.execute(sql`
   UPDATE "adaptation_data" SET
    "nasr_release_version" = "fixes_release_version",
    "nasr_release_date" = "fixes_release_date",
    "nasr_uploaded_at" = "fixes_uploaded_at",
    "nasr_uploaded_by_id" = "fixes_uploaded_by_id";`)
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP COLUMN "fixes_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "fixes_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "fixes_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "fixes_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "airways_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "airways_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "airways_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "airways_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "departure_procedures_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "departure_procedures_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "departure_procedures_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "departure_procedures_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "arrival_procedures_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "arrival_procedures_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "arrival_procedures_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "arrival_procedures_uploaded_by_id";`)
}
