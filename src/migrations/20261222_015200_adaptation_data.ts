import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "adaptation_data" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"accriteria_release_version" varchar,
  	"accriteria_release_date" varchar,
  	"accriteria_uploaded_at" timestamp(3) with time zone,
  	"accriteria_uploaded_by_id" uuid,
  	"airport_release_version" varchar,
  	"airport_release_date" varchar,
  	"airport_uploaded_at" timestamp(3) with time zone,
  	"airport_uploaded_by_id" uuid,
  	"adar_release_version" varchar,
  	"adar_release_date" varchar,
  	"adar_uploaded_at" timestamp(3) with time zone,
  	"adar_uploaded_by_id" uuid,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_accriteria_uploaded_by_id_users_id_fk" FOREIGN KEY ("accriteria_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_airport_uploaded_by_id_users_id_fk" FOREIGN KEY ("airport_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "adaptation_data" ADD CONSTRAINT "adaptation_data_adar_uploaded_by_id_users_id_fk" FOREIGN KEY ("adar_uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "adaptation_data_accriteria_accriteria_uploaded_by_idx" ON "adaptation_data" USING btree ("accriteria_uploaded_by_id");
  CREATE INDEX "adaptation_data_airport_airport_uploaded_by_idx" ON "adaptation_data" USING btree ("airport_uploaded_by_id");
  CREATE INDEX "adaptation_data_adar_adar_uploaded_by_idx" ON "adaptation_data" USING btree ("adar_uploaded_by_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "adaptation_data" CASCADE;`)
}
