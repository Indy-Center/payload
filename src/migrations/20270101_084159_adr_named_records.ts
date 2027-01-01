import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * An ADR's navigation requirement points at a criteria the CMS holds, in place of one of three
 * names, each of which stood for the ZID criteria of that id. A crossing line's class codes become
 * rows with the facility of the class of that code. None is marked excluded: a line kept no sign of
 * it, and the next ADR.xml upload gives it.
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
    SELECT 'ADR ' || r."adr_id" || ', ' || n."criteria" AS "row"
    FROM "adrs_nav_requirements" n JOIN "adrs" r ON r."id" = n."_parent_id"
    WHERE n."criteria"::text NOT IN ('rnav-departure', 'rnav-arrival', 'point-to-point')
      OR NOT EXISTS (
        SELECT 1 FROM "nav_criteria" c
        WHERE c."facility" = 'ZID' AND c."eram_id" = upper(n."criteria"::text))
    ORDER BY 1`,
  )
  // More than one class of a code leaves no telling whose the line means.
  await stopFor(
    db,
    "These crossing lines name an aircraft class the CMS doesn't hold, or holds for more than one facility",
    sql`
    SELECT 'ADR ' || r."adr_id" || ', line ' || coalesce(l."line_id", '') || ', ' || t."text" AS "row"
    FROM "adrs_texts" t
      JOIN "adrs" r ON r."id" = t."parent_id"
      JOIN "adrs_crossing_lines" l ON l."_parent_id" = r."id"
        AND t."path" = 'crossingLines.' || (l."_order" - 1) || '.aircraftClasses'
    WHERE (SELECT count(*) FROM "aircraft_classes" c WHERE c."code" = t."text") <> 1
    ORDER BY 1`,
  )
  await db.execute(sql`
   CREATE TABLE "adrs_crossing_lines_class_criteria" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"facility" varchar,
  	"code" varchar NOT NULL,
  	"excluded" boolean
  );

  INSERT INTO "adrs_crossing_lines_class_criteria" ("_order", "_parent_id", "id", "facility", "code", "excluded")
    SELECT row_number() OVER (PARTITION BY l."id" ORDER BY t."order"), l."id", gen_random_uuid()::text, c."facility", c."code", false
    FROM "adrs_texts" t
      JOIN "adrs_crossing_lines" l ON l."_parent_id" = t."parent_id"
        AND t."path" = 'crossingLines.' || (l."_order" - 1) || '.aircraftClasses'
      JOIN "aircraft_classes" c ON c."code" = t."text";
  DELETE FROM "adrs_texts" WHERE "path" LIKE 'crossingLines.%.aircraftClasses';
  ALTER TABLE "adrs_nav_requirements" ADD COLUMN "criteria_id" uuid;
  UPDATE "adrs_nav_requirements" n SET "criteria_id" = c."id" FROM "nav_criteria" c
    WHERE c."facility" = 'ZID' AND c."eram_id" = upper(n."criteria"::text);
  ALTER TABLE "adrs_nav_requirements" ALTER COLUMN "criteria_id" SET NOT NULL;
  ALTER TABLE "adrs_crossing_lines_class_criteria" ADD CONSTRAINT "adrs_crossing_lines_class_criteria_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adrs_crossing_lines"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "adrs_crossing_lines_class_criteria_order_idx" ON "adrs_crossing_lines_class_criteria" USING btree ("_order");
  CREATE INDEX "adrs_crossing_lines_class_criteria_parent_id_idx" ON "adrs_crossing_lines_class_criteria" USING btree ("_parent_id");
  ALTER TABLE "adrs_nav_requirements" ADD CONSTRAINT "adrs_nav_requirements_criteria_id_nav_criteria_id_fk" FOREIGN KEY ("criteria_id") REFERENCES "public"."nav_criteria"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adrs_nav_requirements_criteria_idx" ON "adrs_nav_requirements" USING btree ("criteria_id");
  ALTER TABLE "adrs_nav_requirements" DROP COLUMN "criteria";
  DROP TYPE "public"."enum_adrs_nav_requirements_criteria";`)
}

/**
 * Stops for an ADR the old shape can't hold, rather than drop a part of it. A line's classes lose
 * their facility, which `up` finds again by their code.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await stopFor(
    db,
    'These ADRs name a criteria other than the three of ZID, or exclude an aircraft class',
    sql`
    SELECT 'ADR ' || r."adr_id" AS "row"
    FROM "adrs" r
    WHERE EXISTS (
        SELECT 1 FROM "adrs_nav_requirements" n JOIN "nav_criteria" c ON c."id" = n."criteria_id"
        WHERE n."_parent_id" = r."id" AND (
          c."facility" <> 'ZID'
          OR c."eram_id" NOT IN ('RNAV-DEPARTURE', 'RNAV-ARRIVAL', 'POINT-TO-POINT')))
      OR EXISTS (
        SELECT 1 FROM "adrs_rels" x
        WHERE x."parent_id" = r."id" AND x."path" = 'excludedAircraftClasses')
      OR EXISTS (
        SELECT 1 FROM "adrs_crossing_lines_class_criteria" k
          JOIN "adrs_crossing_lines" l ON l."id" = k."_parent_id"
        WHERE l."_parent_id" = r."id" AND k."excluded")
    ORDER BY 1`,
  )
  await db.execute(sql`
   CREATE TYPE "public"."enum_adrs_nav_requirements_criteria" AS ENUM('rnav-departure', 'rnav-arrival', 'point-to-point');
  INSERT INTO "adrs_texts" ("order", "parent_id", "path", "text")
    SELECT k."_order", l."_parent_id", 'crossingLines.' || (l."_order" - 1) || '.aircraftClasses', k."code"
    FROM "adrs_crossing_lines_class_criteria" k
      JOIN "adrs_crossing_lines" l ON l."id" = k."_parent_id";
  ALTER TABLE "adrs_crossing_lines_class_criteria" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "adrs_crossing_lines_class_criteria" CASCADE;
  ALTER TABLE "adrs_nav_requirements" DROP CONSTRAINT "adrs_nav_requirements_criteria_id_nav_criteria_id_fk";
  DROP INDEX "adrs_nav_requirements_criteria_idx";
  ALTER TABLE "adrs_nav_requirements" ADD COLUMN "criteria" "enum_adrs_nav_requirements_criteria";
  UPDATE "adrs_nav_requirements" n
    SET "criteria" = lower(c."eram_id")::"enum_adrs_nav_requirements_criteria"
    FROM "nav_criteria" c WHERE c."id" = n."criteria_id";
  ALTER TABLE "adrs_nav_requirements" ALTER COLUMN "criteria" SET NOT NULL;
  ALTER TABLE "adrs_nav_requirements" DROP COLUMN "criteria_id";`)
}
