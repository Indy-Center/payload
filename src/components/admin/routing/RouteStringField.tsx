'use client'

import React from 'react'
import { TextField } from '@payloadcms/ui'
import type { TextFieldClientProps } from 'payload'
import { typedRouteStringProblem } from '@/routing/route'

/**
 * The route string, checked in the form as well as on save. A save only the server refuses can
 * lose its message under the field to a form-state request still in flight, which was not asked
 * to validate. A refusal in the form leaves it unsaved, so the next such request validates.
 */
export function RouteStringField(props: TextFieldClientProps) {
  return <TextField {...props} validate={typedRouteStringProblem} />
}
