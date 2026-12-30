'use client'
import { useEffect, useState } from 'react'
import { useConfig, useFormFields } from '@payloadcms/ui'
import { aircraftOf, type AtctrainerAircraft } from '@/atctrainer/aircraft'
import { idOf } from '@/courseware/ids'
import type { AtctrainerScenario, Position } from '@/payload-types'

/**
 * The ATCTrainer scenario picked in the open scenario form. The form's panel and rows mount together
 * and share one read; one mounting later than `FRESH_FOR` after it asks again.
 */
const FRESH_FOR = 5000

export type PickedScenario = {
  /** vNAS's code; '' when it names none. */
  airportCode: string
  /** As Positions names it; null when it lacks the position. */
  studentPosition: string | null
  removed: boolean
  aircraft: AtctrainerAircraft[]
}

type Read = PickedScenario | 'failed'
let last: { url: string; askedAt: number; answer: Promise<Read> } | null = null

const QUERY = new URLSearchParams([
  ['depth', '1'],
  ...['airportCode', 'studentPosition', 'removed', 'aircraft'].map((name) => [
    `select[${name}]`,
    'true',
  ]),
  ['populate[positions][title]', 'true'],
])

async function read(url: string): Promise<Read> {
  try {
    const response = await fetch(url, { credentials: 'include' })
    if (!response.ok) throw new Error(`ATCTrainer scenario: ${response.status}`)
    const pick = (await response.json()) as AtctrainerScenario
    return {
      airportCode: pick.airportCode ?? '',
      studentPosition: (pick.studentPosition as Position | null)?.title ?? null,
      removed: pick.removed === true,
      aircraft: aircraftOf(pick),
    }
  } catch {
    // The next to mount tries again.
    if (last?.url === url) last = null
    return 'failed'
  }
}

function sharedRead(url: string): Promise<Read> {
  if (last?.url !== url || Date.now() - last.askedAt >= FRESH_FOR)
    last = { url, askedAt: Date.now(), answer: read(url) }
  return last.answer
}

/** The pick, or why there is none to show. */
export function usePickedScenario(): PickedScenario | 'none' | 'reading' | 'failed' {
  const { config } = useConfig()
  const pick = useFormFields(([fields]) =>
    idOf(fields.atctrainerScenario?.value as string | { id: string } | null | undefined),
  )
  const url = pick
    ? `${config.serverURL}${config.routes.api}/atctrainer-scenarios/${pick}?${QUERY}`
    : null
  const [answer, setAnswer] = useState<{ url: string; read: Read } | null>(null)

  useEffect(() => {
    if (!url) return
    let wanted = true
    void sharedRead(url).then((read) => {
      if (wanted) setAnswer({ url, read })
    })
    return () => {
      wanted = false
    }
  }, [url])

  if (!url) return 'none'
  return answer?.url === url ? answer.read : 'reading'
}

const NONE: AtctrainerAircraft[] = []

/** The pick's aircraft: none with no pick, null while they are being read or if they can't be. */
export function usePickedAircraft(): AtctrainerAircraft[] | null {
  const pick = usePickedScenario()
  if (pick === 'none') return NONE
  return typeof pick === 'string' ? null : pick.aircraft
}
