import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "arrival_procedures_common_route" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "arrival_procedures_transitions_fixes" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"fix_id" varchar,
  	"region" varchar
  );
  
  CREATE TABLE "arrival_procedures_transitions" (
  	"_order" integer NOT NULL,
  	"_parent_id" uuid NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"transition_id" varchar
  );
  
  ALTER TABLE "arrival_procedures_common_route" ADD CONSTRAINT "arrival_procedures_common_route_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."arrival_procedures"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "arrival_procedures_transitions_fixes" ADD CONSTRAINT "arrival_procedures_transitions_fixes_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."arrival_procedures_transitions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "arrival_procedures_transitions" ADD CONSTRAINT "arrival_procedures_transitions_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."arrival_procedures"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "arrival_procedures_common_route_order_idx" ON "arrival_procedures_common_route" USING btree ("_order");
  CREATE INDEX "arrival_procedures_common_route_parent_id_idx" ON "arrival_procedures_common_route" USING btree ("_parent_id");
  CREATE INDEX "arrival_procedures_transitions_fixes_order_idx" ON "arrival_procedures_transitions_fixes" USING btree ("_order");
  CREATE INDEX "arrival_procedures_transitions_fixes_parent_id_idx" ON "arrival_procedures_transitions_fixes" USING btree ("_parent_id");
  CREATE INDEX "arrival_procedures_transitions_order_idx" ON "arrival_procedures_transitions" USING btree ("_order");
  CREATE INDEX "arrival_procedures_transitions_parent_id_idx" ON "arrival_procedures_transitions" USING btree ("_parent_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "arrival_procedures_common_route" CASCADE;
  DROP TABLE "arrival_procedures_transitions_fixes" CASCADE;
  DROP TABLE "arrival_procedures_transitions" CASCADE;`)
}
