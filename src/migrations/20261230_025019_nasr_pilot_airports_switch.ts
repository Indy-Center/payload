import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/** One new column, empty: the next NASR upload is the first, and shows airports to pilots. */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" ADD COLUMN "pilot_airports_switched_on" timestamp(3) with time zone;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "adaptation_data" DROP COLUMN "pilot_airports_switched_on";`)
}
