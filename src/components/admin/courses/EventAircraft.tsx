'use client'
import React from 'react'
import type { SelectFieldClientComponent, TextFieldClientComponent } from 'payload'
import {
  SelectField,
  SelectInput,
  TextField,
  useField,
  useForm,
  useFormFields,
} from '@payloadcms/ui'
import type { AtctrainerDifficulty } from '@/atctrainer/aircraft'
import { aircraftOptions, BY_HAND, takenFromAircraft } from '@/courseware/event-aircraft'
import { usePickedAircraft } from './usePickedAircraft'

/** The path of the event row a field is in: "events.0" of "events.0.callsign". */
const rowOf = (path: string) => path.slice(0, path.lastIndexOf('.'))

/** A field of the same event, as the form holds it. */
const useInEvent = (path: string, name: string) =>
  useFormFields(([fields]) => fields[`${rowOf(path)}.${name}`]?.value) as string | null | undefined

/**
 * The aircraft an event is tied to, picked from the ATCTrainer scenario's, or "By hand". Picking one
 * shows its callsign, type and difficulty at once; the save sets them again from the aircraft,
 * whatever the form sends. Going back to "By hand" keeps them, to be typed over.
 */
export const EventAircraft: TextFieldClientComponent = (props) => {
  const { field, path: pathFromProps } = props
  const { value, setValue, path, showError, disabled } = useField<string | null>({
    potentiallyStalePath: pathFromProps,
  })
  const { dispatchFields } = useForm()
  const aircraft = usePickedAircraft()
  const event = {
    aircraft: value,
    callsign: useInEvent(path, 'callsign'),
    aircraftType: useInEvent(path, 'aircraftType'),
    difficulty: useInEvent(path, 'difficulty') as AtctrainerDifficulty | null | undefined,
  }

  const tieTo = (id: string) => {
    setValue(id === BY_HAND ? null : id)
    const chosen = aircraft?.find(({ vnasId }) => vnasId === id)
    if (!chosen) return
    for (const [name, taken] of Object.entries(takenFromAircraft(chosen)))
      dispatchFields({ type: 'UPDATE', path: `${rowOf(path)}.${name}`, value: taken })
  }

  return (
    <SelectInput
      path={path}
      name={field.name}
      label={field.label}
      description={field.admin?.description}
      readOnly={props.readOnly || disabled}
      showError={showError}
      isClearable={false}
      options={aircraftOptions(aircraft, event)}
      value={value || BY_HAND}
      onChange={(option) => {
        const chosen = Array.isArray(option) ? option[0] : option
        if (chosen) tieTo(String(chosen.value))
      }}
    />
  )
}

/** An event's callsign or aircraft type: typed by hand, or its aircraft's and read-only. */
export const EventText: TextFieldClientComponent = (props) => {
  const tied = Boolean(useInEvent(props.path, 'aircraft'))
  return <TextField {...props} readOnly={props.readOnly || tied} />
}

/** An event's difficulty, likewise. */
export const EventDifficulty: SelectFieldClientComponent = (props) => {
  const tied = Boolean(useInEvent(props.path, 'aircraft'))
  return <SelectField {...props} readOnly={props.readOnly || tied} />
}
