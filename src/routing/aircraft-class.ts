/**
 * The rules for an aircraft class's code and its ICAO types (routing decision 0002). `NATALL` is
 * not a class: a route that fits any aircraft has no classes.
 */
export const CODE_PATTERN = /^[A-Z0-9]+$/
export const TYPE_PATTERN = /^[A-Z0-9]{2,4}$/

export const NATALL_MESSAGE = "NATALL means any aircraft: leave a route's classes empty instead."
export const NATNONE_MESSAGE = 'NATNONE is not a class a route can use.'
export const CODE_MESSAGE = 'A class code is letters and digits, such as NATJ.'
export const TYPE_MESSAGE = 'Aircraft types are two to four letters or digits, such as B738.'

/** Upper-case and trimmed; anything that is not text is left for the field's own checks. */
export const upperCase = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value

/** A class's types, each upper-cased, with repeats dropped and the first one's place kept. */
export function normaliseTypes(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  return [...new Set(value.map(upperCase))]
}

export function codeProblem(value: string | null | undefined): string | true {
  if (value === 'NATALL') return NATALL_MESSAGE
  if (value === 'NATNONE') return NATNONE_MESSAGE
  return value && CODE_PATTERN.test(value) ? true : CODE_MESSAGE
}

export function typesProblem(value: readonly string[] | null | undefined): string | true {
  return (value ?? []).every((type) => TYPE_PATTERN.test(type)) ? true : TYPE_MESSAGE
}
