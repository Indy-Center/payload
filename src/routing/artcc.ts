/**
 * The center (ARTCC) a route or ADR belongs to, and those a person edits for (ict decision 0033): an
 * id of three characters, as the FAA's files write a site's.
 */

const ARTCC_PATTERN = /^[A-Z0-9]{3}$/

export const ARTCCS_MESSAGE = 'Give each center by its three-character id, such as ZID.'

/** An id upper-cased and trimmed; anything that is not text is left for the checks. */
export const artccValue = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value

/** A person's centers, each once. */
export const artccsValue = (value: unknown): unknown =>
  Array.isArray(value) ? [...new Set(value.map(artccValue))] : value

export const isArtcc = (value: unknown): value is string =>
  typeof value === 'string' && ARTCC_PATTERN.test(value)

export const artccsProblem = (value: readonly unknown[] | null | undefined): string | true =>
  (value ?? []).every(isArtcc) ? true : ARTCCS_MESSAGE
