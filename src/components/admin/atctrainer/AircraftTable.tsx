import React from 'react'
import type {
  AtctrainerAircraft,
  AtctrainerDifficulty,
  AtctrainerFlightPlan,
  AtctrainerStart,
} from '@/atctrainer/aircraft'

const DIFFICULTY: Record<AtctrainerDifficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
}

/**
 * An ATCTrainer scenario's aircraft, read-only, in the order given: `aircraftOf` puts the removed
 * ones last. Too wide for a phone, it scrolls inside its own box. Imports no server code, so a
 * client component can use it too. `action` puts a control on each aircraft that isn't removed, in
 * the first column, so a phone shows it without scrolling.
 */
export function AircraftTable({
  aircraft,
  action,
}: {
  aircraft: AtctrainerAircraft[]
  action?: (aircraft: AtctrainerAircraft) => React.ReactNode
}) {
  if (aircraft.length === 0) return <p className="atctrainer-aircraft__none">No aircraft.</p>
  return (
    // Focusable, so the keyboard can scroll it.
    <div className="atctrainer-aircraft" role="region" aria-label="Aircraft" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {action && <td />}
            <th scope="col">Callsign</th>
            <th scope="col">Type</th>
            <th scope="col">Difficulty</th>
            <th scope="col">Start</th>
            <th scope="col">Rules</th>
            <th scope="col">From and to</th>
            <th scope="col">Cruise altitude</th>
            <th scope="col">Route</th>
          </tr>
        </thead>
        <tbody>
          {aircraft.map((one) => (
            <tr
              key={one.vnasId}
              className={one.removed ? 'atctrainer-aircraft__removed' : undefined}
            >
              {action && <td>{!one.removed && action(one)}</td>}
              <th scope="row">
                {one.callsign}
                {one.removed && (
                  <>
                    {' '}
                    <span className="edition-tag">Removed from ATCTrainer</span>
                  </>
                )}
              </th>
              <td>{one.aircraftType}</td>
              <td>{DIFFICULTY[one.difficulty]}</td>
              <td>{startText(one.start)}</td>
              {one.flightPlan ? (
                <FlightPlanCells plan={one.flightPlan} />
              ) : (
                <td colSpan={4} className="atctrainer-aircraft__no-plan">
                  No flight plan
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The CMS stores a flight plan unchecked, so any part may be missing. */
function FlightPlanCells({ plan }: { plan: AtctrainerFlightPlan }) {
  return (
    <>
      <td>{plan.rules || '—'}</td>
      <td>
        {plan.departure || '—'} to {plan.destination || '—'}
      </td>
      <td>{plan.cruiseAltitude?.toLocaleString('en-US') ?? '—'}</td>
      <td className="atctrainer-aircraft__route">{plan.route || '—'}</td>
    </>
  )
}

/** "Parking SPOT 1", "Runway 5", the fix, or else the start's type. */
function startText(start: AtctrainerStart | null): string {
  if (start?.type === 'Parking' && start.parking) return `Parking ${start.parking}`
  if (start?.type === 'OnRunway' && start.runway) return `Runway ${start.runway}`
  if (start?.type === 'FixOrFrd' && start.fix) return start.fix
  return start?.type || '—'
}
