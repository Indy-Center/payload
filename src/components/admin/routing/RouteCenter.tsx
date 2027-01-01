'use client'
import React from 'react'
import type { TextFieldClientComponent } from 'payload'
import { SelectInput, TextField, useAuth, useField } from '@payloadcms/ui'
import { mayActAs } from '@/cms-admin'
import type { User } from '@/payload-types'

/**
 * A route's center. On a new route, someone who edits for several picks one of theirs and the CMS
 * admin types any; for everyone else, and on a stored route, it is only shown.
 */
export const RouteCenter: TextFieldClientComponent = (props) => {
  const { field, path: pathFromProps } = props
  const { user } = useAuth<User>()
  const { value, setValue, path, showError, disabled } = useField<string | null>({
    potentiallyStalePath: pathFromProps,
  })
  const centers = user?.artccs ?? []
  const choosesAny = mayActAs(user)

  if (props.readOnly || choosesAny || centers.length < 2)
    return <TextField {...props} readOnly={props.readOnly || !choosesAny} />

  return (
    <SelectInput
      path={path}
      name={field.name}
      label={field.label}
      required={field.required}
      description={field.admin?.description}
      readOnly={disabled}
      showError={showError}
      isClearable={false}
      options={centers.map((center) => ({ label: center, value: center }))}
      value={value ?? undefined}
      onChange={(option) => {
        const chosen = Array.isArray(option) ? option[0] : option
        if (chosen) setValue(chosen.value)
      }}
    />
  )
}
