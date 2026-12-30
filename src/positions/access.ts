import type { PayloadRequest } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'

/**
 * Only the CMS admin starts a sync from vNAS, of positions or of ATCTrainer scenarios: from either
 * list or the jobs queue's API.
 */
export const maySyncPositions = ({ req }: { req: Pick<PayloadRequest, 'user'> }) =>
  mayActAs(req.user as RoleHolder)
