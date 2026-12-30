import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * An airport's information for pilots: new columns and tables only. Airports already stored keep
 * everything, with the new fields empty and `show_to_pilots` false.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_airports_parking_for" AS ENUM('airline', 'cargo', 'general-aviation', 'business', 'military', 'helicopter', 'other');
  CREATE TYPE "public"."enum_airports_scenery_type" AS ENUM('freeware', 'payware');
  CREATE TYPE "public"."enum_airports_scenery_by" AS ENUM('none', 'developer', 'partner');
  CREATE TYPE "public"."enum_airports_facility_kind" AS ENUM('airport', 'heliport', 'seaplane-base', 'balloonport', 'gliderport', 'ultralight');
  CREATE TABLE "airports_images" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"image_id" uuid NOT NULL,
  	"caption" varchar,
  	"credit" varchar
  );
  
  CREATE TABLE "airports_parking_for" (
  	"order" integer NOT NULL,
  	"parent_id" varchar NOT NULL,
  	"value" "enum_airports_parking_for",
  	"id" uuid PRIMARY KEY NOT NULL
  );
  
  CREATE TABLE "airports_parking_rows" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"who" varchar NOT NULL,
  	"where" varchar NOT NULL
  );
  
  CREATE TABLE "airports_parking" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"notes" varchar,
  	"image_id" uuid
  );
  
  CREATE TABLE "airports_scenery" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"title" varchar NOT NULL,
  	"url" varchar NOT NULL,
  	"type" "enum_airports_scenery_type" NOT NULL,
  	"by" "enum_airports_scenery_by" DEFAULT 'none' NOT NULL,
  	"developer" varchar,
  	"partner_id" uuid,
  	"image_id" uuid,
  	"credit" varchar
  );
  
  CREATE TABLE "airports_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "airports_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"simulators_id" uuid
  );
  
  ALTER TABLE "airports" ADD COLUMN "show_to_pilots" boolean DEFAULT false;
  ALTER TABLE "airports" ADD COLUMN "facility_kind" "enum_airports_facility_kind";
  ALTER TABLE "airports" ADD COLUMN "public_use" boolean;
  ALTER TABLE "airports" ADD COLUMN "city" varchar;
  ALTER TABLE "airports" ADD COLUMN "description" varchar;
  ALTER TABLE "airports" ADD COLUMN "history" jsonb;
  ALTER TABLE "airports_images" ADD CONSTRAINT "airports_images_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "airports_images" ADD CONSTRAINT "airports_images_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_parking_for" ADD CONSTRAINT "airports_parking_for_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."airports_parking"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_parking_rows" ADD CONSTRAINT "airports_parking_rows_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."airports_parking"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_parking" ADD CONSTRAINT "airports_parking_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "airports_parking" ADD CONSTRAINT "airports_parking_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_scenery" ADD CONSTRAINT "airports_scenery_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "airports_scenery" ADD CONSTRAINT "airports_scenery_image_id_media_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "airports_scenery" ADD CONSTRAINT "airports_scenery_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_texts" ADD CONSTRAINT "airports_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_rels" ADD CONSTRAINT "airports_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."airports"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "airports_rels" ADD CONSTRAINT "airports_rels_simulators_fk" FOREIGN KEY ("simulators_id") REFERENCES "public"."simulators"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "airports_images_order_idx" ON "airports_images" USING btree ("_order");
  CREATE INDEX "airports_images_parent_id_idx" ON "airports_images" USING btree ("_parent_id");
  CREATE INDEX "airports_images_image_idx" ON "airports_images" USING btree ("image_id");
  CREATE INDEX "airports_parking_for_order_idx" ON "airports_parking_for" USING btree ("order");
  CREATE INDEX "airports_parking_for_parent_idx" ON "airports_parking_for" USING btree ("parent_id");
  CREATE INDEX "airports_parking_rows_order_idx" ON "airports_parking_rows" USING btree ("_order");
  CREATE INDEX "airports_parking_rows_parent_id_idx" ON "airports_parking_rows" USING btree ("_parent_id");
  CREATE INDEX "airports_parking_order_idx" ON "airports_parking" USING btree ("_order");
  CREATE INDEX "airports_parking_parent_id_idx" ON "airports_parking" USING btree ("_parent_id");
  CREATE INDEX "airports_parking_image_idx" ON "airports_parking" USING btree ("image_id");
  CREATE INDEX "airports_scenery_order_idx" ON "airports_scenery" USING btree ("_order");
  CREATE INDEX "airports_scenery_parent_id_idx" ON "airports_scenery" USING btree ("_parent_id");
  CREATE INDEX "airports_scenery_partner_idx" ON "airports_scenery" USING btree ("partner_id");
  CREATE INDEX "airports_scenery_image_idx" ON "airports_scenery" USING btree ("image_id");
  CREATE INDEX "airports_texts_order_parent" ON "airports_texts" USING btree ("order","parent_id");
  CREATE INDEX "airports_rels_order_idx" ON "airports_rels" USING btree ("order");
  CREATE INDEX "airports_rels_parent_idx" ON "airports_rels" USING btree ("parent_id");
  CREATE INDEX "airports_rels_path_idx" ON "airports_rels" USING btree ("path");
  CREATE INDEX "airports_rels_simulators_id_idx" ON "airports_rels" USING btree ("simulators_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "airports_images" CASCADE;
  DROP TABLE "airports_parking_for" CASCADE;
  DROP TABLE "airports_parking_rows" CASCADE;
  DROP TABLE "airports_parking" CASCADE;
  DROP TABLE "airports_scenery" CASCADE;
  DROP TABLE "airports_texts" CASCADE;
  DROP TABLE "airports_rels" CASCADE;
  ALTER TABLE "airports" DROP COLUMN "show_to_pilots";
  ALTER TABLE "airports" DROP COLUMN "facility_kind";
  ALTER TABLE "airports" DROP COLUMN "public_use";
  ALTER TABLE "airports" DROP COLUMN "city";
  ALTER TABLE "airports" DROP COLUMN "description";
  ALTER TABLE "airports" DROP COLUMN "history";
  DROP TYPE "public"."enum_airports_parking_for";
  DROP TYPE "public"."enum_airports_scenery_type";
  DROP TYPE "public"."enum_airports_scenery_by";
  DROP TYPE "public"."enum_airports_facility_kind";`)
}
