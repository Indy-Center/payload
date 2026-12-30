import React from 'react'
import type { UIFieldServerProps } from 'payload'
import { aircraftOf } from '@/atctrainer/aircraft'
import { AircraftTable } from './AircraftTable'

/** An ATCTrainer scenario's own aircraft, under the fields of its read-only form. */
export function ScenarioAircraft({ data }: UIFieldServerProps) {
  return (
    <div className="field-type atctrainer-aircraft-field">
      <h3>Aircraft</h3>
      <AircraftTable aircraft={aircraftOf(data)} />
    </div>
  )
}
