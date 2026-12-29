'use client'

import { useLayoutEffect, useRef } from 'react'
import {
  useForm,
  useFormModified,
  useFormProcessing,
  useFormSubmitted,
  useWatchForm,
} from '@payloadcms/ui'

/**
 * Keeps the messages of a refused save under their fields until the form is edited again; shows
 * nothing itself. Payload asks for the form's state a moment after typing, and before the first
 * refusal it asks without validating. When Save follows the typing at once, that answer arrives
 * after the refusal and marks every field valid. The form is unmodified from a refusal to the next
 * edit, so no answer in between was asked about it, and the messages one clears are put back.
 */
export function KeepRefusedFields() {
  const { dispatchFields } = useForm()
  const { fields } = useWatchForm()
  const submitted = useFormSubmitted()
  const modified = useFormModified()
  const processing = useFormProcessing()
  const last = useRef({ fields, processing })
  const refused = useRef<{ path: string; message: string }[]>([])

  // Before the browser paints, so a message put back never blinks.
  useLayoutEffect(() => {
    const before = last.current
    last.current = { fields, processing }

    if (!submitted || modified) {
      refused.current = []
      return
    }
    if (before.processing && !processing) {
      // Only what this save was refused for, which Payload has just written afresh: a field
      // corrected since an earlier refusal can still carry its old message.
      refused.current = Object.entries(fields).flatMap(([path, field]) =>
        field !== before.fields[path] && field.valid === false && field.errorMessage
          ? [{ path, message: field.errorMessage }]
          : [],
      )
      return
    }
    const cleared = refused.current.filter(({ path }) => fields[path]?.valid === true)
    if (cleared.length) dispatchFields({ type: 'ADD_SERVER_ERRORS', errors: cleared })
  }, [dispatchFields, fields, modified, processing, submitted])

  return null
}
