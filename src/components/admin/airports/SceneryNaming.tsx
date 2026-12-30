'use client'
import React, { useEffect, useRef, useState } from 'react'
import { useFormFields } from '@payloadcms/ui'
import type { UIFieldClientProps } from 'payload'
import { useEndpoint } from '../useEndpoint'

/**
 * Sits in a scenery row beside whom it names. Choosing "Developer", "Partner" or "Nobody named"
 * empties the field that then hides, since a form still sends a hidden field and a row sent with
 * both is refused. Shows a note while the chosen partner isn't published.
 */
export const SceneryNaming = ({ path }: UIFieldClientProps) => {
  const row = path.slice(0, path.lastIndexOf('.'))
  const by = useFormFields(([fields]) => fields[`${row}.by`]?.value)
  const partner = useFormFields(([fields]) => fields[`${row}.partner`]?.value)
  const dispatch = useFormFields(([, dispatch]) => dispatch)

  const chosen = useRef(by)
  useEffect(() => {
    if (chosen.current === by) return
    chosen.current = by
    for (const who of ['developer', 'partner'])
      if (who !== by) dispatch({ type: 'UPDATE', path: `${row}.${who}`, value: null, valid: true })
  }, [by, dispatch, row])

  const call = useEndpoint()
  const ask = useRef(call)
  useEffect(() => {
    ask.current = call
  })
  const id = by === 'partner' && typeof partner === 'string' ? partner : null
  const [unpublished, setUnpublished] = useState<string | null>(null)
  useEffect(() => {
    if (!id) return
    let current = true
    // A list, since some accounts read published partners alone: to them this one is left out.
    const query = `where[id][equals]=${id}&depth=0&select[status]=true`
    void ask.current(`/partners?${query}`, 'get').then((answer) => {
      if (!current) return
      // An account that may not read partners is refused, and isn't told either way.
      const found = answer.ok ? (answer.body.docs as { status?: string }[]) : null
      setUnpublished(found && found[0]?.status !== 'published' ? id : null)
    })
    return () => {
      current = false
    }
  }, [id])

  if (!id || unpublished !== id) return null
  return (
    <p role="status">
      This partner isn&apos;t published, so the library names nobody for this scenery.
    </p>
  )
}
