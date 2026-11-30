import type { PostgresAdapterArgs } from '@payloadcms/db-postgres'

type SchemaHook = NonNullable<PostgresAdapterArgs['beforeSchemaInit']>[number]

/**
 * Lets an array hold an array of the same name, as a lesson outline's `items` hold `items`.
 * Payload's Postgres adapter names the relation between an array's table and its parent's after
 * the field, so the table in the middle has two relations called `items`, which Drizzle refuses
 * ("There are multiple relations with name…"). A field's `dbName` doesn't change that. This gives
 * the lower of the two the lower table's name, on both its sides, before Drizzle reads them. It
 * names nothing in the database, and the key Payload reads the rows by is unchanged.
 */
export const nestedArrayRelations: SchemaHook = ({ adapter, schema }) => {
  for (const relations of Object.values(adapter.rawRelations)) {
    const toParent = relations._parentID?.relationName
    for (const relation of Object.values(relations)) {
      if (!toParent || relation.type !== 'many' || relation.relationName !== toParent) continue
      const name = `_${relation.to}`
      adapter.rawRelations[relation.to]._parentID.relationName = name
      relation.relationName = name
    }
  }
  return schema
}
