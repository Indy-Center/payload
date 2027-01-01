import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * The rest of what an ADAR holds: a silent route string in place of its route string, clearance
 * text, content criteria and transmitted altitudes. Stored routes have none until the next ADAR.xml
 * upload.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "adars_transmitted_altitudes" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"lower_altitude" numeric,
  	"upper_altitude" numeric,
  	"transmitted_altitude" numeric,
  	"transmitted_altitude_fix" varchar
  );

  CREATE TABLE "adars_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );

  ALTER TABLE "adars" ALTER COLUMN "route_string" DROP NOT NULL;
  ALTER TABLE "adars" ADD COLUMN "silent_route_string" varchar;
  ALTER TABLE "adars" ADD COLUMN "clearance_text" varchar;
  ALTER TABLE "adars_transmitted_altitudes" ADD CONSTRAINT "adars_transmitted_altitudes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."adars"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adars_texts" ADD CONSTRAINT "adars_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."adars"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "adars_transmitted_altitudes_order_idx" ON "adars_transmitted_altitudes" USING btree ("_order");
  CREATE INDEX "adars_transmitted_altitudes_parent_id_idx" ON "adars_transmitted_altitudes" USING btree ("_parent_id");
  CREATE INDEX "adars_texts_order_parent" ON "adars_texts" USING btree ("order","parent_id");`)
}

/**
 * Stops for a silent route, which the old shape can't hold. The other fields are dropped: the next
 * upload after `up` gives them again.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  const silent = await db.execute<{ row: string }>(sql`
    SELECT coalesce("adar_id", "silent_route_string", "id"::text) AS "row"
    FROM "adars" WHERE "route_string" IS NULL ORDER BY 1`)
  if (silent.rows.length > 0) {
    throw new Error(
      `These routes are silent, with no route string: ${silent.rows.map(({ row }) => row).join('; ')}. Nothing was changed.`,
    )
  }
  await db.execute(sql`
   ALTER TABLE "adars_transmitted_altitudes" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "adars_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "adars_transmitted_altitudes" CASCADE;
  DROP TABLE "adars_texts" CASCADE;
  ALTER TABLE "adars" ALTER COLUMN "route_string" SET NOT NULL;
  ALTER TABLE "adars" DROP COLUMN "silent_route_string";
  ALTER TABLE "adars" DROP COLUMN "clearance_text";`)
}
