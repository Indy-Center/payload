import type { JobsConfig, TaskConfig } from 'payload'
import { syncAtctrainerScenarios, type ScenariosSyncReport } from '@/atctrainer/sync'
import { maySyncPositions } from './access'
import { syncPositions, type SyncReport } from './sync'

/** The queue the daily jobs run in. */
const DAILY = 'daily'

/**
 * The sync from vNAS, once a day at 09:00 UTC (early morning in Indiana, after US evening traffic),
 * on Payload's jobs queue. A failure is logged and the job marked failed; the next day tries again.
 */
export const syncPositionsTask: TaskConfig<{ input: Record<string, never>; output: SyncReport }> = {
  slug: 'syncPositions',
  label: 'Sync positions from vNAS',
  outputSchema: [
    { name: 'added', type: 'number', required: true },
    { name: 'changed', type: 'number', required: true },
    { name: 'retired', type: 'number', required: true },
  ],
  schedule: [{ cron: '0 0 9 * * *', queue: DAILY }],
  handler: async ({ req }) => ({ output: await syncPositions(req) }),
}

/**
 * The ATCTrainer scenarios' sync, ten minutes after the positions', so a position new to vNAS is
 * there for a scenario to name. It fails as that one does.
 */
export const syncAtctrainerScenariosTask: TaskConfig<{
  input: Record<string, never>
  output: ScenariosSyncReport
}> = {
  slug: 'syncAtctrainerScenarios',
  label: 'Sync ATCTrainer scenarios from vNAS',
  outputSchema: [
    { name: 'added', type: 'number', required: true },
    { name: 'changed', type: 'number', required: true },
    { name: 'removed', type: 'number', required: true },
  ],
  schedule: [{ cron: '0 10 9 * * *', queue: DAILY }],
  handler: async ({ req }) => ({ output: await syncAtctrainerScenarios(req) }),
}

/**
 * Payload's jobs queue. The app runs on one long-lived server, so it checks its daily queue every
 * few minutes itself. Tests never run it: they start a sync as the button does.
 *
 * Queueing, running and cancelling through the jobs API are for the CMS admin only, since every job
 * is a sync from vNAS, which only the CMS admin may start.
 */
export const jobs: JobsConfig = {
  tasks: [syncPositionsTask, syncAtctrainerScenariosTask],
  autoRun: [{ cron: '0 */5 * * * *', queue: DAILY }],
  shouldAutoRun: () => !process.env.VITEST,
  access: { queue: maySyncPositions, run: maySyncPositions, cancel: maySyncPositions },
}
