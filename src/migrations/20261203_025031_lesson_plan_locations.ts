import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_lesson_plans_locations" AS ENUM('classroom', 'live', 'sweatbox');
  CREATE TABLE "lesson_plans_locations" (
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"value" "enum_lesson_plans_locations",
  	"id" uuid PRIMARY KEY NOT NULL
  );
  
  ALTER TABLE "lesson_plans_locations" ADD CONSTRAINT "lesson_plans_locations_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."lesson_plans"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "lesson_plans_locations_order_idx" ON "lesson_plans_locations" USING btree ("order");
  CREATE INDEX "lesson_plans_locations_parent_idx" ON "lesson_plans_locations" USING btree ("parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "lesson_plans_locations" CASCADE;
  DROP TYPE "public"."enum_lesson_plans_locations";`)
}
