'use client'
import { useEffect, useState } from 'react'
import { useConfig, useFormFields } from '@payloadcms/ui'
import { aircraftOf, type AtctrainerAircraft } from '@/atctrainer/aircraft'
import { idOf } from '@/courseware/ids'

/**
 * The aircraft of the ATCTrainer scenario picked in the open scenario form: none with no pick, null
 * while they are being read or if they can't be. The form's rows mount together and share one read;
 * a row mounting later than `FRESH_FOR` after it asks again.
 */
const FRESH_FOR = 5000

type Aircraft = AtctrainerAircraft[] | null
let last: { url: string; askedAt: number; answer: Promise<Aircraft> } | null = null

async function read(url: string): Promise<Aircraft> {
  try {
    const response = await fetch(url, { credentials: 'include' })
    if (!response.ok) throw new Error(`ATCTrainer scenario: ${response.status}`)
    return aircraftOf(await response.json())
  } catch {
    // The next row to mount tries again.
    if (last?.url === url) last = null
    return null
  }
}

function sharedRead(url: string): Promise<Aircraft> {
  if (last?.url !== url || Date.now() - last.askedAt >= FRESH_FOR)
    last = { url, askedAt: Date.now(), answer: read(url) }
  return last.answer
}

const NONE: AtctrainerAircraft[] = []

export function usePickedAircraft(): Aircraft {
  const { config } = useConfig()
  const pick = useFormFields(([fields]) =>
    idOf(fields.atctrainerScenario?.value as string | { id: string } | null | undefined),
  )
  const url = pick
    ? `${config.serverURL}${config.routes.api}/atctrainer-scenarios/${pick}?depth=0&select[aircraft]=true`
    : null
  const [answer, setAnswer] = useState<{ url: string; aircraft: Aircraft } | null>(null)

  useEffect(() => {
    if (!url) return
    let wanted = true
    void sharedRead(url).then((aircraft) => {
      if (wanted) setAnswer({ url, aircraft })
    })
    return () => {
      wanted = false
    }
  }, [url])

  if (!url) return NONE
  return answer?.url === url ? answer.aircraft : null
}
