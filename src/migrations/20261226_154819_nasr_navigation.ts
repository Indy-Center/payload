import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * The NASR bundle replaces ERAM's three navigation files (ict 0024). Adds arrival procedures, a
 * procedure's RNAV flag and the bundle's group in the adaptation data; drops a procedure's
 * navigation criteria, an airway's altitudes and the three files' groups. Rows are kept without
 * the dropped fields.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "arrival_procedures" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"procedure_id" varchar NOT NULL,
  	"rnav" boolean,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "arrival_procedures_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "departure_procedures" ADD COLUMN "rnav" boolean;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "arrival_procedures_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "nasr_uploaded_by_id" uuid;
  ALTER TABLE "arrival_procedures_texts" ADD CONSTRAINT "arrival_procedures_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."arrival_procedures"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "arrival_procedures_procedure_id_idx" ON "arrival_procedures" USING btree ("procedure_id");
  CREATE INDEX "arrival_procedures_updated_at_idx" ON "arrival_procedures" USING btree ("updated_at");
  CREATE INDEX "arrival_procedures_created_at_idx" ON "arrival_procedures" USING btree ("created_at");
  CREATE INDEX "arrival_procedures_texts_order_parent" ON "arrival_procedures_texts" USING btree ("order","parent_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_arrival_procedures_fk" FOREIGN KEY ("arrival_procedures_id") REFERENCES "public"."arrival_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_nasr_uploaded_by_id_users_id_fk" FOREIGN KEY ("nasr_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_arrival_procedures_id_idx" ON "payload_locked_documents_rels" USING btree ("arrival_procedures_id");
  CREATE INDEX "adaptation_data_nasr_nasr_uploaded_by_idx" ON "adaptation_data" USING btree ("nasr_uploaded_by_id");
  `)
  await db.execute(sql`
   ALTER TABLE "departure_procedures_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "departure_procedures_texts" CASCADE;
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_dp_uploaded_by_id_users_id_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_airway_uploaded_by_id_users_id_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_fix_uploaded_by_id_users_id_fk";
  
  DROP INDEX "adaptation_data_dp_dp_uploaded_by_idx";
  DROP INDEX "adaptation_data_airway_airway_uploaded_by_idx";
  DROP INDEX "adaptation_data_fix_fix_uploaded_by_idx";
  ALTER TABLE "airways" DROP COLUMN "lower_altitude";
  ALTER TABLE "airways" DROP COLUMN "upper_altitude";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "dp_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "airway_uploaded_by_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "fix_uploaded_by_id";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "departure_procedures_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" uuid NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  ALTER TABLE "airways" ADD COLUMN "lower_altitude" numeric;
  ALTER TABLE "airways" ADD COLUMN "upper_altitude" numeric;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "dp_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "airway_uploaded_by_id" uuid;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_release_version" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_release_date" varchar;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_uploaded_at" timestamp(3) with time zone;
  ALTER TABLE "adaptation_data" ADD COLUMN "fix_uploaded_by_id" uuid;
  ALTER TABLE "departure_procedures_texts" ADD CONSTRAINT "departure_procedures_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."departure_procedures"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "departure_procedures_texts_order_parent" ON "departure_procedures_texts" USING btree ("order","parent_id");
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_dp_uploaded_by_id_users_id_fk" FOREIGN KEY ("dp_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_airway_uploaded_by_id_users_id_fk" FOREIGN KEY ("airway_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_fix_uploaded_by_id_users_id_fk" FOREIGN KEY ("fix_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_dp_dp_uploaded_by_idx" ON "adaptation_data" USING btree ("dp_uploaded_by_id");
  CREATE INDEX "adaptation_data_airway_airway_uploaded_by_idx" ON "adaptation_data" USING btree ("airway_uploaded_by_id");
  CREATE INDEX "adaptation_data_fix_fix_uploaded_by_idx" ON "adaptation_data" USING btree ("fix_uploaded_by_id");
  `)
  await db.execute(sql`
   ALTER TABLE "arrival_procedures" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "arrival_procedures_texts" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "arrival_procedures" CASCADE;
  DROP TABLE "arrival_procedures_texts" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_arrival_procedures_fk";
  
  ALTER TABLE "adaptation_data" DROP CONSTRAINT "adaptation_data_nasr_uploaded_by_id_users_id_fk";
  
  DROP INDEX "payload_locked_documents_rels_arrival_procedures_id_idx";
  DROP INDEX "adaptation_data_nasr_nasr_uploaded_by_idx";
  ALTER TABLE "departure_procedures" DROP COLUMN "rnav";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "arrival_procedures_id";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_release_version";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_release_date";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_uploaded_at";
  ALTER TABLE "adaptation_data" DROP COLUMN "nasr_uploaded_by_id";
  `)
}
