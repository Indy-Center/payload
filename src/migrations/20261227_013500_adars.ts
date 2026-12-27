import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * The `routes` collection becomes `adars` (payload decision 0006). Everything is renamed in place,
 * so every route keeps its row, its id, its airports, classes and navigation requirements: the
 * three tables, their enums, indexes, constraints and id sequence, the locked-documents column,
 * and the admin preferences kept under the collection's slug.
 */

const TABLES = ['', '_nav_requirements', '_rels']
const ENUMS = ['source', 'nav_requirements_criteria']
/** Table suffix, then the constraint's own suffix. A primary key's index is renamed with it. */
const CONSTRAINTS = [
  ['', '_pkey'],
  ['_nav_requirements', '_nav_requirements_pkey'],
  ['_nav_requirements', '_nav_requirements_parent_id_fk'],
  ['_rels', '_rels_pkey'],
  ['_rels', '_rels_parent_fk'],
  ['_rels', '_rels_airports_fk'],
  ['_rels', '_rels_aircraft_classes_fk'],
]
const INDEXES = [
  '_adar_id_idx',
  '_public_id_idx',
  '_updated_at_idx',
  '_created_at_idx',
  '_nav_requirements_order_idx',
  '_nav_requirements_parent_id_idx',
  '_rels_order_idx',
  '_rels_parent_idx',
  '_rels_path_idx',
  '_rels_airports_id_idx',
  '_rels_aircraft_classes_id_idx',
]

/** The statements that rename the collection `from` to `to`; both are slugs written here. */
const rename = (from: string, to: string) =>
  [
    ...TABLES.map((table) => `ALTER TABLE "${from}${table}" RENAME TO "${to}${table}"`),
    ...ENUMS.map((name) => `ALTER TYPE "public"."enum_${from}_${name}" RENAME TO "enum_${to}_${name}"`),
    `ALTER SEQUENCE "${from}_rels_id_seq" RENAME TO "${to}_rels_id_seq"`,
    ...CONSTRAINTS.map(
      ([table, name]) =>
        `ALTER TABLE "${to}${table}" RENAME CONSTRAINT "${from}${name}" TO "${to}${name}"`,
    ),
    ...INDEXES.map((name) => `ALTER INDEX "${from}${name}" RENAME TO "${to}${name}"`),
    `ALTER TABLE "payload_locked_documents_rels" RENAME COLUMN "${from}_id" TO "${to}_id"`,
    `ALTER TABLE "payload_locked_documents_rels" RENAME CONSTRAINT "payload_locked_documents_rels_${from}_fk" TO "payload_locked_documents_rels_${to}_fk"`,
    `ALTER INDEX "payload_locked_documents_rels_${from}_id_idx" RENAME TO "payload_locked_documents_rels_${to}_id_idx"`,
    // A list's columns are kept under `collection-<slug>`, a document's under `collection-<slug>-<id>`.
    `UPDATE "payload_preferences" SET "key" = 'collection-${to}' || substr("key", ${'collection-'.length + from.length + 1})
       WHERE "key" = 'collection-${from}' OR "key" LIKE 'collection-${from}-%'`,
  ].join(';\n')

type Db = MigrateUpArgs['db']

/** Each route's id with how many rows of each kind hang off it, as one line of text. */
async function rowsOf(db: Db, slug: string): Promise<string[]> {
  const { rows } = await db.execute<{ row: string }>(
    sql.raw(`
      SELECT r."id" || ' (' ||
        (SELECT count(*) FROM "${slug}_rels" x WHERE x."parent_id" = r."id") || ' airports and classes, ' ||
        (SELECT count(*) FROM "${slug}_nav_requirements" n WHERE n."_parent_id" = r."id") || ' navigation requirements)' AS "row"
      FROM "${slug}" r ORDER BY r."id"`),
  )
  return rows.map(({ row }) => row)
}

async function renameKeepingRows(db: Db, from: string, to: string): Promise<void> {
  const before = await rowsOf(db, from)
  await db.execute(sql.raw(rename(from, to)))
  const after = new Set(await rowsOf(db, to))
  const lost = before.filter((row) => !after.has(row))
  // The migration's transaction is rolled back, so nothing was changed.
  if (lost.length > 0 || after.size !== before.length)
    throw new Error(
      `Renaming ${from} to ${to} did not carry every row: ${before.length} before and ` +
        `${after.size} after, without ${lost.join('; ') || 'none of the old ones'}. Nothing was changed.`,
    )
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await renameKeepingRows(db, 'routes', 'adars')
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await renameKeepingRows(db, 'adars', 'routes')
}
