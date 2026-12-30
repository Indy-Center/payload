import { randomBytes } from 'crypto'
import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** The simulators the CMS starts with, in the order they are listed. */
export const SIMULATORS = [
  { name: 'Microsoft Flight Simulator 2024', shortName: 'MSFS 2024', slug: 'msfs-2024', order: 1 },
  { name: 'Microsoft Flight Simulator 2020', shortName: 'MSFS 2020', slug: 'msfs-2020', order: 2 },
  { name: 'X-Plane 12', shortName: 'XP12', slug: 'x-plane-12', order: 3 },
  { name: 'X-Plane 11', shortName: 'XP11', slug: 'x-plane-11', order: 4 },
]

/** A version 7 UUID, as Payload gives every record here: the time in milliseconds, then random. */
function uuidv7(): string {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(Date.now(), 0, 6)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * The Simulators collection with its four rows (SIMULATORS), and the `airports:editor` role, a new
 * value of the roles enum that no account is given here.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_users_roles" ADD VALUE 'airports:editor';
  CREATE TABLE "simulators" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"short_name" varchar NOT NULL,
  	"slug" varchar NOT NULL,
  	"order" numeric DEFAULT 0 NOT NULL,
  	"retired" boolean DEFAULT false,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "simulators_id" uuid;
  CREATE UNIQUE INDEX "simulators_name_idx" ON "simulators" USING btree ("name");
  CREATE UNIQUE INDEX "simulators_slug_idx" ON "simulators" USING btree ("slug");
  CREATE INDEX "simulators_retired_idx" ON "simulators" USING btree ("retired");
  CREATE INDEX "simulators_updated_at_idx" ON "simulators" USING btree ("updated_at");
  CREATE INDEX "simulators_created_at_idx" ON "simulators" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_simulators_fk" FOREIGN KEY ("simulators_id") REFERENCES "public"."simulators"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_simulators_id_idx" ON "payload_locked_documents_rels" USING btree ("simulators_id");`)

  for (const { name, shortName, slug, order } of SIMULATORS) {
    await db.execute(sql`
      INSERT INTO "simulators" ("id", "name", "short_name", "slug", "order")
      VALUES (${uuidv7()}, ${name}, ${shortName}, ${slug}, ${order})`)
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "simulators" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "simulators" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_simulators_fk";
  
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE text;
  DROP TYPE "public"."enum_users_roles";
  CREATE TYPE "public"."enum_users_roles" AS ENUM('cms:admin', 'training:admin', 'training:lead', 'partners:editor', 'routing:editor');
  ALTER TABLE "users_roles" ALTER COLUMN "value" SET DATA TYPE "public"."enum_users_roles" USING "value"::"public"."enum_users_roles";
  DROP INDEX "payload_locked_documents_rels_simulators_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "simulators_id";`)
}
