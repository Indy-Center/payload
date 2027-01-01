import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * A navigation criteria keeps its group's facility and its surveillance list as the file writes it.
 * It keeps its advanced navigation capabilities too, which need no change here: `nav_criteria_texts`
 * holds every list of texts. Those stored before have none of the three until the next upload of
 * IERRCriteria.xml.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "nav_criteria" ADD COLUMN "group_facility" varchar;
  ALTER TABLE "nav_criteria" ADD COLUMN "surveillance_list" varchar;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DELETE FROM "nav_criteria_texts" WHERE "path" = 'advancedNavCapabilityList';
  ALTER TABLE "nav_criteria" DROP COLUMN "group_facility";
  ALTER TABLE "nav_criteria" DROP COLUMN "surveillance_list";`)
}
