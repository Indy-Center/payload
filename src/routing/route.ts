/**
 * The rules for a route (routing decisions 0001, 0005, 0006 and 0007). The messages are what an
 * editor reads when a save is refused.
 */
import { hasText } from '@/has-text'

export const ROUTE_STRING_PATTERN = /^[A-Z0-9./+]{1,97}$/
export const MAX_ALTITUDE = 99900

export const ROUTE_STRING_MESSAGE =
  "A route string is written in ADAR's dotted form, such as ..OWEBO..NUSMM.ANTHM5., using letters, digits, dots, / and +."
export const SILENT_MESSAGE = 'A silent route has a silent route string in place of a route string.'
export const DEPARTURE_MESSAGE = 'Give the route at least one departure airport.'
export const ARRIVAL_MESSAGE = 'Give the route at least one arrival airport.'
export const ALTITUDE_MESSAGE = 'Altitudes are between 0 and 99,900 feet.'
export const ALTITUDE_ORDER_MESSAGE = "The lower altitude can't be above the upper."
export const NAV_REPEAT_MESSAGE = 'Each navigation requirement can be listed once.'
export const EVENT_PARTS_MESSAGE = 'An event route needs a name, a start and an end.'
export const EVENT_ORDER_MESSAGE = "The event's end must be after its start."
export const ORDER_MESSAGE =
  "Give a permanent route an order: lower is preferred, and it ranks among ADAR's."
export const WHOLE_NUMBER_MESSAGE = 'Use a whole number.'

/** A route string upper-cased and trimmed; anything that is not text is left for the checks. */
export const routeStringValue = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value

export const routeStringProblem = (value: string | null | undefined): string | true =>
  value && ROUTE_STRING_PATTERN.test(value) ? true : ROUTE_STRING_MESSAGE

/** A route from ADAR.xml may be silent: a silent route string, in place of the route string. */
export function storedRouteStringProblem(
  value: string | null | undefined,
  { source, silentRouteString }: { source?: string | null; silentRouteString?: string | null },
): string | true {
  if (source !== 'adar' || !silentRouteString) return routeStringProblem(value)
  return value ? SILENT_MESSAGE : true
}

export const hasEntries = (value: unknown): boolean => Array.isArray(value) && value.length > 0

export const isWhole = (value: unknown): boolean => Number.isInteger(value)

export function altitudeProblem(
  value: number | null | undefined,
  other?: { lower?: number | null; upper?: number | null },
): string | true {
  if (value == null) return ALTITUDE_MESSAGE
  if (!isWhole(value) || value < 0 || value > MAX_ALTITUDE) return ALTITUDE_MESSAGE
  if (other?.lower != null && other.upper != null && other.lower > other.upper)
    return ALTITUDE_ORDER_MESSAGE
  return true
}

/** `criteria` is whatever tells one from another: its row's id, or its facility and id in a file. */
export function navRequirementsProblem(
  value: readonly { criteria?: unknown }[] | null | undefined,
): string | true {
  const seen = (value ?? []).map((row) => row?.criteria).filter(Boolean)
  return new Set(seen).size === seen.length ? true : NAV_REPEAT_MESSAGE
}

export type EventParts = { name?: string | null; start?: string | null; end?: string | null }

/** True when any part of the event is filled: the route is an event route, or meant to be. */
export const hasEventPart = (event: EventParts | null | undefined): boolean =>
  Boolean(event && (hasText(event.name) || event.start || event.end))

export const isCompleteEvent = (event: EventParts | null | undefined): boolean =>
  Boolean(event && hasText(event.name) && event.start && event.end)

export function eventPartsProblem(event: EventParts | null | undefined): string | true {
  return !hasEventPart(event) || isCompleteEvent(event) ? true : EVENT_PARTS_MESSAGE
}

export function eventOrderProblem(event: EventParts | null | undefined): string | true {
  if (!event?.start || !event.end) return true
  return new Date(event.end).getTime() > new Date(event.start).getTime()
    ? true
    : EVENT_ORDER_MESSAGE
}

/** A permanent route (no event part) needs an order; an event route may go without (0006). */
export function orderProblem(
  value: number | null | undefined,
  event: EventParts | null | undefined,
): string | true {
  if (value == null) return hasEventPart(event) ? true : ORDER_MESSAGE
  return isWhole(value) ? true : WHOLE_NUMBER_MESSAGE
}
