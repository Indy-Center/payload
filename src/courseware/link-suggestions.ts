/**
 * What a course's scenario is offered to link to, by name and by callsign (decision 0081): only
 * ever suggested, so nothing is linked until an author presses and saves. Imports no server code,
 * since the form decides it.
 */
import type { AtctrainerAircraft } from '@/atctrainer/aircraft'

const asCompared = (text: string | null | undefined) => (text ?? '').trim().toLowerCase()

/** The one item vNAS still lists that reads the same as `wanted`; null for none, or for several. */
function onlyMatch<Item extends { removed?: boolean | null }>(
  wanted: string | null | undefined,
  items: Item[],
  textOf: (item: Item) => string,
): Item | null {
  const text = asCompared(wanted)
  if (!text) return null
  const matches = items.filter((item) => !item.removed && asCompared(textOf(item)) === text)
  return matches.length === 1 ? matches[0] : null
}

/** The ATCTrainer scenario of this scenario's name, for one with no pick or a removed one. */
export const suggestedScenario = <Listed extends { name: string; removed?: boolean | null }>(
  name: string | null | undefined,
  scenarios: Listed[],
): Listed | null => onlyMatch(name, scenarios, (scenario) => scenario.name)

/**
 * Whether the aircraft an event is tied to is removed or not in the pick. False for an event tied to
 * none, and while the pick's aircraft are still being read (null).
 */
export function aircraftIsGone(
  tiedTo: string | null | undefined,
  aircraft: AtctrainerAircraft[] | null,
): boolean {
  if (!tiedTo || !aircraft) return false
  return aircraft.find(({ vnasId }) => vnasId === tiedTo)?.removed ?? true
}

/** The pick's aircraft of an event's callsign, for an event tied to none or to one that is gone. */
export function suggestedAircraft(
  event: { aircraft?: string | null; callsign?: string | null },
  aircraft: AtctrainerAircraft[] | null,
): AtctrainerAircraft | null {
  if (!aircraft || (event.aircraft && !aircraftIsGone(event.aircraft, aircraft))) return null
  return onlyMatch(event.callsign, aircraft, ({ callsign }) => callsign)
}
