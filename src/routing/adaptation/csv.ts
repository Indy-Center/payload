/**
 * A CSV reader of our own, as far as the FAA's files need one: a record to a line, fields split on
 * commas, a double-quoted field holding commas and doubled quotes, every field trimmed, a
 * byte-order mark dropped and blank lines skipped. A quoted field can't run over a line.
 */

/** A field and the comma that ends it: quoted, else everything up to the comma. */
const FIELD = /\s*(?:"((?:[^"]|"")*)"[^,]*|([^,]*))(,|$)/y

/** One line's fields. */
export function csvFields(line: string): string[] {
  const fields: string[] = []
  FIELD.lastIndex = 0
  for (;;) {
    const [, quoted, plain, comma] = FIELD.exec(line)!
    fields.push((quoted?.replaceAll('""', '"') ?? plain).trim())
    if (!comma) return fields
  }
}

/** The text's lines, without its byte-order mark and its blank ones. */
export const csvLines = (text: string): string[] =>
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')

/** Each line's fields, the header line's included. */
export const readCsv = (lines: readonly string[]): string[][] => lines.map(csvFields)
