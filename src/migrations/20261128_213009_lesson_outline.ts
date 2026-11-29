import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "lesson_plans_lesson_outline_items_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"body" varchar,
  	"teacher_note" varchar,
  	"resources" jsonb
  );
  
  CREATE TABLE "lesson_plans_lesson_outline_items" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"body" varchar,
  	"teacher_note" varchar,
  	"resources" jsonb
  );
  
  CREATE TABLE "lesson_plans_lesson_outline" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"body" varchar,
  	"teacher_note" varchar,
  	"resources" jsonb
  );
  
  ALTER TABLE "lesson_plans_lesson_outline_items_items" ADD CONSTRAINT "lesson_plans_lesson_outline_items_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."lesson_plans_lesson_outline_items"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "lesson_plans_lesson_outline_items" ADD CONSTRAINT "lesson_plans_lesson_outline_items_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."lesson_plans_lesson_outline"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "lesson_plans_lesson_outline" ADD CONSTRAINT "lesson_plans_lesson_outline_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."lesson_plans"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "lesson_plans_lesson_outline_items_items_order_idx" ON "lesson_plans_lesson_outline_items_items" USING btree ("_order");
  CREATE INDEX "lesson_plans_lesson_outline_items_items_parent_id_idx" ON "lesson_plans_lesson_outline_items_items" USING btree ("_parent_id");
  CREATE INDEX "lesson_plans_lesson_outline_items_order_idx" ON "lesson_plans_lesson_outline_items" USING btree ("_order");
  CREATE INDEX "lesson_plans_lesson_outline_items_parent_id_idx" ON "lesson_plans_lesson_outline_items" USING btree ("_parent_id");
  CREATE INDEX "lesson_plans_lesson_outline_order_idx" ON "lesson_plans_lesson_outline" USING btree ("_order");
  CREATE INDEX "lesson_plans_lesson_outline_parent_id_idx" ON "lesson_plans_lesson_outline" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "lesson_plans_lesson_outline_items_items" CASCADE;
  DROP TABLE "lesson_plans_lesson_outline_items" CASCADE;
  DROP TABLE "lesson_plans_lesson_outline" CASCADE;`)
}
