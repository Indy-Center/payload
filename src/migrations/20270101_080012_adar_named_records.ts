import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A route's navigation requirement points at a criteria the CMS holds, in place of one of three
 * names, and a criteria has a title naming its facility. Each name stood for the ZID criteria of
 * that id, so every requirement is carried over to it, manual and event routes' too: no upload
 * rewrites those.
 */

type Db = MigrateUpArgs['db']

/** Throws, naming each row `rows` selects as text; the migration's transaction is rolled back. */
async function stopFor(db: Db, problem: string, rows: ReturnType<typeof sql>): Promise<void> {
  const found = await db.execute<{ row: string }>(rows)
  if (found.rows.length > 0) {
    throw new Error(
      `${problem}: ${found.rows.map(({ row }) => row).join('; ')}. Nothing was changed.`,
    )
  }
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await stopFor(
    db,
    "These navigation requirements name a criteria that isn't RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT, or that the CMS doesn't hold for ZID",
    sql`
    SELECT 'route ' || coalesce(r."adar_id", r."route_string") || ' (' || r."id" || '), ' || n."criteria" AS "row"
    FROM "adars_nav_requirements" n JOIN "adars" r ON r."id" = n."_parent_id"
    WHERE n."criteria"::text NOT IN ('rnav-departure', 'rnav-arrival', 'point-to-point')
      OR NOT EXISTS (
        SELECT 1 FROM "nav_criteria" c
        WHERE c."facility" = 'ZID' AND c."eram_id" = upper(n."criteria"::text))
    ORDER BY 1`,
  )
  await db.execute(sql`
   ALTER TABLE "adars_nav_requirements" ADD COLUMN "criteria_id" uuid;
  UPDATE "adars_nav_requirements" n SET "criteria_id" = c."id" FROM "nav_criteria" c
    WHERE c."facility" = 'ZID' AND c."eram_id" = upper(n."criteria"::text);
  ALTER TABLE "adars_nav_requirements" ALTER COLUMN "criteria_id" SET NOT NULL;
  ALTER TABLE "nav_criteria" ADD COLUMN "title" varchar;
  UPDATE "nav_criteria" SET "title" = "facility" || ' ' || "eram_id";
  ALTER TABLE "adars_nav_requirements" ADD CONSTRAINT "adars_nav_requirements_criteria_id_nav_criteria_id_fk" FOREIGN KEY ("criteria_id") REFERENCES "public"."nav_criteria"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adars_nav_requirements_criteria_idx" ON "adars_nav_requirements" USING btree ("criteria_id");
  CREATE INDEX "nav_criteria_title_idx" ON "nav_criteria" USING btree ("title");
  ALTER TABLE "adars_nav_requirements" DROP COLUMN "criteria";
  DROP TYPE "public"."enum_adars_nav_requirements_criteria";`)
}

/** Stops for a route the old shape can't hold, rather than drop a part of it. */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await stopFor(
    db,
    'These routes name a criteria other than the three of ZID, or exclude an aircraft class',
    sql`
    SELECT 'route ' || coalesce(r."adar_id", r."route_string") || ' (' || r."id" || ')' AS "row"
    FROM "adars" r
    WHERE EXISTS (
        SELECT 1 FROM "adars_nav_requirements" n JOIN "nav_criteria" c ON c."id" = n."criteria_id"
        WHERE n."_parent_id" = r."id" AND (
          c."facility" <> 'ZID'
          OR c."eram_id" NOT IN ('RNAV-DEPARTURE', 'RNAV-ARRIVAL', 'POINT-TO-POINT')))
      OR EXISTS (
        SELECT 1 FROM "adars_rels" x
        WHERE x."parent_id" = r."id" AND x."path" = 'excludedAircraftClasses')
    ORDER BY 1`,
  )
  await db.execute(sql`
   CREATE TYPE "public"."enum_adars_nav_requirements_criteria" AS ENUM('rnav-departure', 'rnav-arrival', 'point-to-point');
  ALTER TABLE "adars_nav_requirements" DROP CONSTRAINT "adars_nav_requirements_criteria_id_nav_criteria_id_fk";
  DROP INDEX "adars_nav_requirements_criteria_idx";
  DROP INDEX "nav_criteria_title_idx";
  ALTER TABLE "adars_nav_requirements" ADD COLUMN "criteria" "enum_adars_nav_requirements_criteria";
  UPDATE "adars_nav_requirements" n
    SET "criteria" = lower(c."eram_id")::"enum_adars_nav_requirements_criteria"
    FROM "nav_criteria" c WHERE c."id" = n."criteria_id";
  ALTER TABLE "adars_nav_requirements" ALTER COLUMN "criteria" SET NOT NULL;
  ALTER TABLE "adars_nav_requirements" DROP COLUMN "criteria_id";
  ALTER TABLE "nav_criteria" DROP COLUMN "title";`)
}
