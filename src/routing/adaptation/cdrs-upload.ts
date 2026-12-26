import type { PayloadRequest } from 'payload'
import type { Cdr } from '@/payload-types'
import { sameValue } from '@/routing/edited-since-upload'
import { context } from './adar-upload'
import type { CdrFile } from './cdrs'
import type { RecordReport } from './form'

/**
 * The CDRs `codedswap_db.csv` supplies (ict 0014, 0023). Matched on `code`: one in the file is
 * created or has every field replaced, and a stored one missing from the file is deleted. Nothing
 * refers to a CDR. The collection refuses every write through access, so these are made below it.
 * The stored CDRs are all read at once.
 */
export async function writeCdrs(
  req: PayloadRequest,
  file: CdrFile,
  dryRun: boolean,
): Promise<RecordReport> {
  const as = { req, user: req.user, overrideAccess: true, depth: 0, context } as const
  const { docs: stored } = await req.payload.find({
    collection: 'cdrs',
    pagination: false,
    sort: 'code',
    ...as,
  })
  const byCode = new Map(stored.map((doc) => [doc.code, doc]))
  let added = 0
  let unchanged = 0
  const changed: string[] = []
  const removed: string[] = []

  for (const record of file.cdrs) {
    const existing = byCode.get(record.code)
    byCode.delete(record.code)
    if (!existing) {
      added += 1
      if (!dryRun) await req.payload.create({ collection: 'cdrs', data: record, ...as })
    } else if (
      Object.entries(record).every(([name, value]) => sameValue(existing[name as keyof Cdr], value))
    ) {
      unchanged += 1
    } else {
      changed.push(record.code)
      if (!dryRun) {
        await req.payload.update({ collection: 'cdrs', id: existing.id, data: record, ...as })
      }
    }
  }

  // What is left was not in the file.
  for (const [code, doc] of byCode) {
    removed.push(code)
    if (!dryRun) await req.payload.delete({ collection: 'cdrs', id: doc.id, ...as })
  }

  return { added, changed, unchanged, editedByHand: [], removed, skipped: file.skipped }
}
