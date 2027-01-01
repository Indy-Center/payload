/**
 * The rules for an aircraft class's facility, its code, its ICAO types (routing decision 0002) and
 * its carriers (0009). `NATALL` is not a class: a route that fits any aircraft has no classes.
 */
export const CODE_PATTERN = /^[A-Z0-9]+$/
export const TYPE_PATTERN = /^[A-Z0-9]{2,4}$/
export const FACILITY_PATTERN = /^[A-Z][A-Z0-9]{2}$/

export const NATALL_MESSAGE = "NATALL means any aircraft: leave a route's classes empty instead."
export const NATNONE_MESSAGE = 'NATNONE is not a class a route can use.'
export const CODE_MESSAGE = 'A class code is letters and digits, such as NATJ.'
export const TYPE_MESSAGE = 'Aircraft types are two to four letters or digits, such as B738.'
export const FACILITY_MESSAGE = 'A facility is three letters or digits, such as NAT or ZID.'

/** Upper-case and trimmed; anything that is not text is left for the field's own checks. */
export const upperCase = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value

/** A class's types or carriers, each upper-cased, with repeats dropped and the first one's place kept. */
export function normaliseTypes(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  return [...new Set(value.map(upperCase))]
}

/**
 * A class needs a facility. One stored before classes had one has none until the next
 * `ACCriteria.xml` gives it one, and can be saved meanwhile; `stored` is what the class had before
 * the save. A class that has one keeps one.
 */
export function facilityProblem(
  value: string | null | undefined,
  { operation, stored }: { operation?: string; stored?: string | null },
): string | true {
  if (!value && operation === 'update' && !stored) return true
  return value && FACILITY_PATTERN.test(value) ? true : FACILITY_MESSAGE
}

export function codeProblem(value: string | null | undefined): string | true {
  if (value === 'NATALL') return NATALL_MESSAGE
  if (value === 'NATNONE') return NATNONE_MESSAGE
  return value && CODE_PATTERN.test(value) ? true : CODE_MESSAGE
}

/** What the files' schema allows; an airline's designator is three letters. */
export const CARRIER_PATTERN = /^[A-Z]{1,7}$/
export const CARRIER_MESSAGE = 'Carriers are one to seven letters, such as DAL.'

export function carriersProblem(value: readonly string[] | null | undefined): string | true {
  return (value ?? []).every((carrier) => CARRIER_PATTERN.test(carrier)) ? true : CARRIER_MESSAGE
}

export function typesProblem(value: readonly string[] | null | undefined): string | true {
  return (value ?? []).every((type) => TYPE_PATTERN.test(type)) ? true : TYPE_MESSAGE
}
