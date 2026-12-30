import type { Endpoint } from 'payload'
import { unauthorized } from '@/bearer-token'
import { maySyncPositions } from '@/positions/access'
import { VnasUnusable } from '@/positions/vnas'
import { SCENARIOS_SYNC_PATH } from './paths'
import { syncAtctrainerScenarios } from './sync'

export const atctrainerEndpoints: Endpoint[] = [
  {
    // The ATCTrainer scenarios list's "Sync from vNAS", for the CMS admin. Answers `{ added,
    // changed, removed }`, or `{ errors: [{ message }] }` when it failed and nothing changed.
    path: SCENARIOS_SYNC_PATH,
    method: 'post',
    handler: async (req) => {
      if (!req.user) return unauthorized()
      if (!maySyncPositions({ req }))
        return Response.json(
          { errors: [{ message: 'Only a CMS admin may sync scenarios from vNAS.' }] },
          { status: 403 },
        )
      try {
        return Response.json(await syncAtctrainerScenarios(req))
      } catch (error) {
        // Either way the sync's transaction rolled back, and the sync logged it.
        const vnas = error instanceof VnasUnusable
        const message = vnas
          ? error.message
          : `The sync could not be saved: ${(error as Error).message}`
        return Response.json(
          { errors: [{ message: `${message} Nothing was changed.` }] },
          { status: vnas ? 502 : 500 },
        )
      }
    },
  },
]
