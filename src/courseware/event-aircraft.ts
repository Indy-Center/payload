/**
 * A scenario event tied to one of the aircraft of its scenario's ATCTrainer scenario (decision
 * 0081): what it takes from the aircraft, and how the event's picker offers them. Imports no server
 * code, so the form and the server share it.
 */
import type { AtctrainerAircraft, AtctrainerDifficulty } from '@/atctrainer/aircraft'

/** What a tied event takes from its aircraft. The three stay stored on the event. */
export const takenFromAircraft = ({ callsign, aircraftType, difficulty }: AtctrainerAircraft) => ({
  callsign,
  aircraftType,
  difficulty,
})

const DIFFICULTY_NAME: Record<AtctrainerDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
}

type Shown = {
  callsign?: string | null
  aircraftType?: string | null
  difficulty?: AtctrainerDifficulty | null
}

/** "QQQ101 · B738 · Easy", leaving out what is empty. */
const labelOf = ({ callsign, aircraftType, difficulty }: Shown) =>
  [callsign, aircraftType, difficulty && DIFFICULTY_NAME[difficulty]].filter(Boolean).join(' · ')

/** What the picker calls an event tied to no aircraft. Never stored: such an event has none. */
export const BY_HAND = 'by-hand'

/**
 * An event's picker: "By hand", then the pick's aircraft in order. A removed one is offered only to
 * the event already tied to it, marked. An aircraft that isn't in the pick is shown, marked the
 * same, by the values the event last had; while the pick is still being read (`aircraft` null) it
 * can't be told, so the event's own aircraft is shown unmarked.
 */
export function aircraftOptions(
  aircraft: AtctrainerAircraft[] | null,
  event: Shown & { aircraft?: string | null },
): { label: string; value: string }[] {
  const options = [
    { label: 'By hand', value: BY_HAND },
    ...(aircraft ?? [])
      .filter(({ removed, vnasId }) => !removed || vnasId === event.aircraft)
      .map((one) => ({
        label: one.removed ? `${labelOf(one)} (removed)` : labelOf(one),
        value: one.vnasId,
      })),
  ]
  if (event.aircraft && !options.some(({ value }) => value === event.aircraft)) {
    const label = labelOf(event)
    options.push({ label: aircraft ? `${label} (removed)` : label, value: event.aircraft })
  }
  return options
}
