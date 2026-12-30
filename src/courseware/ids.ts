/** The id of a relationship, whether it came back populated or not. */
export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Whether a value could be a record's id. The database refuses to look up one that couldn't. */
export const isRecordId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value)

/** `idOf` for a value nothing has checked, such as one in a rich text: null when it is no id. */
export function recordIdOf(value: unknown): string | null {
  const id: unknown = idOf(value as string | { id: string } | null | undefined)
  return isRecordId(id) ? id : null
}
