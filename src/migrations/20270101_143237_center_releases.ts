import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * The ADAR.xml and ADR.xml releases are kept for each center, in a list. The ones stored before are
 * ZID's.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_adaptation_data_center_releases_file" AS ENUM('adar', 'adr');
  CREATE TABLE "adaptation_data_center_releases" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"artcc" varchar NOT NULL,
  	"file" "enum_adaptation_data_center_releases_file" NOT NULL,
  	"release_version" varchar,
  	"release_date" varchar,
  	"uploaded_at" timestamp(3) with time zone,
  	"uploaded_by_id" uuid
  );

  INSERT INTO "adaptation_data_center_releases"
    ("_order", "_parent_id", "id", "artcc", "file", "release_version", "release_date", "uploaded_at", "uploaded_by_id")
  SELECT 1, "id", gen_random_uuid()::text, 'ZID', 'adar', "adar_release_version", "adar_release_date", "adar_uploaded_at", "adar_uploaded_by_id"
  FROM "adaptation_data"
  WHERE coalesce("adar_release_version", "adar_release_date", "adar_uploaded_at"::text) IS NOT NULL;
  INSERT INTO "adaptation_data_center_releases"
    ("_order", "_parent_id", "id", "artcc", "file", "release_version", "release_date", "uploaded_at", "uploaded_by_id")
  SELECT 2, "id", gen_random_uuid()::text, 'ZID', 'adr', "adr_release_version", "adr_release_date", "adr_uploaded_at", "adr_uploaded_by_id"
  FROM "adaptation_data"
  WHERE coalesce("adr_release_version", "adr_release_date", "adr_uploaded_at"::text) IS NOT NULL;

  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_adar_uploaded_by_id_users_id_fk";

  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_adr_uploaded_by_id_users_id_fk";

  DROP INDEX "adaptation_data_adar_adar_uploaded_by_idx";
  DROP INDEX "adaptation_data_adr_adr_uploaded_by_idx";
  ALTER TABLE "adaptation_data_center_releases" ADD CONSTRAINT "adaptation_data_center_releases_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data_center_releases" ADD CONSTRAINT "adaptation_data_center_releases_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adaptation_data"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "adaptation_data_center_releases_order_idx" ON "adaptation_data_center_releases" USING btree ("_order");
  CREATE INDEX "adaptation_data_center_releases_parent_id_idx" ON "adaptation_data_center_releases" USING btree ("_parent_id");
  CREATE INDEX "adaptation_data_center_releases_uploaded_by_idx" ON "adaptation_data_center_releases" USING btree ("uploaded_by_id");
  ALTER TABLE "adaptation_data" DROP COLUMN "adar_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "adar_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "adar_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "adar_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "adr_uploaded_by_id";`)
}

/** Stops for another center's release, which the old shape has no place for. */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const others = await db.execute<{ row: string }>(sql`
    SELECT "artcc" || ' ' || upper("file"::text) || '.xml' AS "row"
    FROM "adaptation_data_center_releases" WHERE "artcc" <> 'ZID'
    ORDER BY 1`)
  if (others.rows.length > 0) {
    throw new Error(
      `These releases are not ZID's: ${others.rows.map(({ row }) => row).join('; ')}. Nothing was changed.`,
    )
  }
  await db.execute(sql`
   ALTER TABLE "adaptation_data" ADD COLUMN "adar_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adar_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adar_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "adar_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "adr_uploaded_by_id" uuid;
  UPDATE "adaptation_data" SET
    "adar_release_version" = "entry"."release_version",
    "adar_release_date" = "entry"."release_date",
    "adar_uploaded_at" = "entry"."uploaded_at",
    "adar_uploaded_by_id" = "entry"."uploaded_by_id"
  FROM "adaptation_data_center_releases" AS "entry"
  WHERE "entry"."_parent_id" = "adaptation_data"."id" AND "entry"."file" = 'adar';
  UPDATE "adaptation_data" SET
    "adr_release_version" = "entry"."release_version",
    "adr_release_date" = "entry"."release_date",
    "adr_uploaded_at" = "entry"."uploaded_at",
    "adr_uploaded_by_id" = "entry"."uploaded_by_id"
  FROM "adaptation_data_center_releases" AS "entry"
  WHERE "entry"."_parent_id" = "adaptation_data"."id" AND "entry"."file" = 'adr';
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_adar_uploaded_by_id_users_id_fk" FOREIGN KEY ("adar_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_adr_uploaded_by_id_users_id_fk" FOREIGN KEY ("adr_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_adar_adar_uploaded_by_idx" ON "adaptation_data" USING btree ("adar_uploaded_by_id");
  CREATE INDEX "adaptation_data_adr_adr_uploaded_by_idx" ON "adaptation_data" USING btree ("adr_uploaded_by_id");
  DROP TABLE "adaptation_data_center_releases" CASCADE;
  DROP TYPE "public"."enum_adaptation_data_center_releases_file";`)
}
