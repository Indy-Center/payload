'use client'
import React from 'react'
import type { GroupFieldClientComponent } from 'payload'
import { GroupField, useFormFields } from '@payloadcms/ui'
import {
  DETAILS_NO_LONGER_USED,
  detailsShown,
  heldDetails,
  type FlightPlanDetails,
} from '@/courseware/flight-plan-details'
import { usePickedAircraft } from './usePickedAircraft'

/**
 * An event's flight plan details, shown only where `detailsShown` says, with a line above them once
 * vNAS has the aircraft's flight plan.
 */
export const EventFlightPlan: GroupFieldClientComponent = (props) => {
  const { path } = props
  const aircraft = usePickedAircraft()
  const event = path.slice(0, path.lastIndexOf('.'))
  const tiedTo = useFormFields(([fields]) => fields[`${event}.aircraft`]?.value) as string | null
  const holdsDetails = useFormFields(([fields]) => {
    const value = <Name extends keyof FlightPlanDetails>(name: Name) =>
      fields[`${path}.${name}`]?.value as FlightPlanDetails[Name] | null | undefined
    return (
      heldDetails({
        rules: value('rules'),
        destination: value('destination'),
        altitude: value('altitude'),
        route: value('route'),
        remarks: value('remarks'),
      }) !== null
    )
  })

  const shown = detailsShown(tiedTo, holdsDetails, aircraft)
  if (shown === 'hidden') return null
  return (
    <>
      {shown === 'unused' && <p className="unused-details-note">{DETAILS_NO_LONGER_USED}</p>}
      <GroupField {...props} />
    </>
  )
}
