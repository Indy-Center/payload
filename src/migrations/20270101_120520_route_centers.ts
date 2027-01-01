import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A route and an ADR belong to a center, and an id is unique within one. Everything stored before is
 * ZID's.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "adars_adar_id_idx";
  DROP INDEX "adrs_adr_id_idx";
  ALTER TABLE "adars" ADD COLUMN "artcc" varchar DEFAULT 'ZID' NOT NULL;
  ALTER TABLE "adars" ALTER COLUMN "artcc" DROP DEFAULT;
  ALTER TABLE "adrs" ADD COLUMN "artcc" varchar DEFAULT 'ZID' NOT NULL;
  ALTER TABLE "adrs" ALTER COLUMN "artcc" DROP DEFAULT;
  CREATE INDEX "adars_artcc_idx" ON "adars" USING btree ("artcc");
  CREATE UNIQUE INDEX "artcc_adarId_idx" ON "adars" USING btree ("artcc","adar_id");
  CREATE INDEX "adrs_artcc_idx" ON "adrs" USING btree ("artcc");
  CREATE UNIQUE INDEX "artcc_adrId_idx" ON "adrs" USING btree ("artcc","adr_id");
  CREATE INDEX "adars_adar_id_idx" ON "adars" USING btree ("adar_id");
  CREATE INDEX "adrs_adr_id_idx" ON "adrs" USING btree ("adr_id");`)
}

/** Stops for another center's record, which the old shape would make ZID's. */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const others = await db.execute<{ row: string }>(sql`
    SELECT "artcc" || ' route ' || coalesce("adar_id", "route_string", "id"::text) AS "row"
    FROM "adars" WHERE "artcc" <> 'ZID'
    UNION ALL
    SELECT "artcc" || ' ADR ' || "adr_id" FROM "adrs" WHERE "artcc" <> 'ZID'
    ORDER BY 1`)
  if (others.rows.length > 0) {
    throw new Error(
      `These records are not ZID's: ${others.rows.map(({ row }) => row).join('; ')}. Nothing was changed.`,
    )
  }
  await db.execute(sql`
   DROP INDEX "adars_artcc_idx";
  DROP INDEX "artcc_adarId_idx";
  DROP INDEX "adrs_artcc_idx";
  DROP INDEX "artcc_adrId_idx";
  DROP INDEX "adars_adar_id_idx";
  DROP INDEX "adrs_adr_id_idx";
  CREATE UNIQUE INDEX "adars_adar_id_idx" ON "adars" USING btree ("adar_id");
  CREATE UNIQUE INDEX "adrs_adr_id_idx" ON "adrs" USING btree ("adr_id");
  ALTER TABLE "adars" DROP COLUMN "artcc";
  ALTER TABLE "adrs" DROP COLUMN "artcc";`)
}
