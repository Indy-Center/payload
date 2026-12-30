'use client'

import { useLayoutEffect, useRef } from 'react'
import {
  useForm,
  useFormModified,
  useFormProcessing,
  useFormSubmitted,
  useWatchForm,
} from '@payloadcms/ui'

/** How long Payload's form waits after a change before it asks for its state. */
const ASKS_AFTER = 250

/**
 * Keeps each message of a refused save under its field until that field's own value changes or a
 * check finds it valid; shows nothing itself. Payload asks for the form's state a moment after
 * typing, and before the first refusal it asks without validating. When Save follows the typing at
 * once, that answer arrives after the refusal and marks every field valid.
 *
 * An answer doesn't say whether it was validated, so this works out which can't have been. Until the
 * form is edited and left alone for as long as Payload waits, nothing has asked for a check, and
 * what an answer clears is put back. After that one unchecked answer can still come first, so the
 * next clearing is put back too. On an edited form that change makes Payload ask for a check, and
 * the clearing after it stands.
 */
export function KeepRefusedFields() {
  const { dispatchFields } = useForm()
  const { fields } = useWatchForm()
  const submitted = useFormSubmitted()
  const modified = useFormModified()
  const processing = useFormProcessing()
  const last = useRef({ fields, processing, modified, at: 0 })
  const refused = useRef<{ path: string; message: string; value: unknown }[]>([])
  const check = useRef<'not asked' | 'asked' | 'next'>('not asked')

  // Before the browser paints, so a message put back never blinks.
  useLayoutEffect(() => {
    const before = last.current
    const at = performance.now()
    last.current = { fields, processing, modified, at }

    if (!submitted) {
      refused.current = []
      return
    }
    if (before.processing && !processing) {
      // Only what this save was refused for, which Payload has just written afresh: a field
      // corrected since an earlier refusal can still carry its old message.
      refused.current = Object.entries(fields).flatMap(([path, field]) =>
        field !== before.fields[path] && field.valid === false && field.errorMessage
          ? [{ path, message: field.errorMessage, value: field.value }]
          : [],
      )
      check.current = 'not asked'
      return
    }
    if (check.current === 'not asked' && before.modified && at - before.at >= ASKS_AFTER)
      check.current = 'asked'

    refused.current = refused.current.filter(({ path, value }) => fields[path]?.value === value)
    const cleared = refused.current.filter(({ path }) => fields[path]?.valid === true)
    if (!cleared.length) return
    if (modified && check.current === 'next') {
      refused.current = []
      return
    }
    if (check.current === 'asked') check.current = 'next'
    dispatchFields({ type: 'ADD_SERVER_ERRORS', errors: cleared })
  }, [dispatchFields, fields, modified, processing, submitted])

  return null
}
