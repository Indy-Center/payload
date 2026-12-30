'use client'
import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, useAuth } from '@payloadcms/ui'
import { SCENARIOS_SYNC_PATH } from '@/atctrainer/paths'
import type { ScenariosSyncReport } from '@/atctrainer/sync'
import { CMS_ADMIN } from '@/cms-admin'
import type { User } from '@/payload-types'
import { useEndpoint } from '../useEndpoint'

/**
 * "Sync from vNAS" above the ATCTrainer scenarios, for the CMS admin only: copies them now rather
 * than at the nightly sync, and says how many were added, changed and removed. It looks as the
 * Positions list's does, and shares its styles.
 */
export function SyncScenariosButton() {
  const { user } = useAuth<User>()
  const call = useEndpoint()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)

  if (!user?.roles?.includes(CMS_ADMIN)) return null

  const sync = async () => {
    setBusy(true)
    setMessage(null)
    const outcome = await call(SCENARIOS_SYNC_PATH)
    if (outcome.ok) {
      const { added, changed, removed } = outcome.body as ScenariosSyncReport
      setMessage({
        text: `Synced from vNAS: ${added} added, ${changed} changed, ${removed} removed.`,
        failed: false,
      })
      router.refresh()
    } else {
      const text =
        outcome.unreachable || outcome.errors.length
          ? outcome.messages[0]
          : 'The sync failed. Nothing was changed.'
      setMessage({ text, failed: true })
    }
    setBusy(false)
  }

  return (
    <div className="positions-sync">
      <Button buttonStyle="secondary" size="small" onClick={sync} disabled={busy} margin={false}>
        {busy ? 'Syncing…' : 'Sync from vNAS'}
      </Button>
      {message && (
        <p
          role={message.failed ? 'alert' : 'status'}
          className={`positions-sync__message${message.failed ? ' positions-sync__message--failed' : ''}`}
        >
          {message.text}
        </p>
      )}
    </div>
  )
}
