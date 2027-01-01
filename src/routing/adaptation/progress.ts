import type { Payload } from 'payload'
import type { User } from '@/payload-types'
import { centersKept } from '@/routing/access'

/**
 * How far the last checks and uploads got, kept where it outlives the request and the server: each
 * step is written as it starts, on a connection of its own, so an attempt that never answers
 * still leaves the step it stopped in, with the time and the memory in use. The screen shows it.
 *
 * One attempt is kept for each owner, which is also who is shown it, beside the CMS admin.
 */

/**
 * Whose an attempt is:
 *
 * - `shared`: only files every center shares, from someone who keeps them. Every routing editor's.
 * - `center`: one center's own files, shared ones with them or not. Its editors'.
 * - `sender`: any other, and every attempt until its files say which it is. Its sender's alone.
 */
export type AttemptOwner =
  | { kind: 'shared' }
  | { kind: 'center'; artcc: string }
  | { kind: 'sender'; id: string; email: string }

const KEY_PREFIX = 'adaptation-upload-attempt:'

function keyOf(owner: AttemptOwner): string {
  if (owner.kind === 'center') return `${KEY_PREFIX}center:${owner.artcc}`
  if (owner.kind === 'sender') return `${KEY_PREFIX}sender:${owner.id}`
  return `${KEY_PREFIX}shared`
}

export type ProgressStep = {
  step: string
  /** Milliseconds since the attempt started. */
  afterMs: number
  /** The server's memory in use, in MB: all of it, and its JavaScript heap. */
  memoryMb: number
  heapMb: number
}

export type UploadProgress = {
  of: AttemptOwner
  which: 'check' | 'upload'
  startedAt: string
  /** When the server that ran it started; a later start means it has restarted since. */
  serverStartedAt: string
  steps: ProgressStep[]
  /** How it ended: null while it runs, or if it never ended. */
  ended: 'answered' | 'refused' | 'failed' | null
  /** What it failed with, when it failed. */
  failure?: string
}

export type Progress = {
  step: (name: string) => Promise<void>
  /** Hands the attempt, its steps so far included, from its sender to this owner. */
  belongsTo: (owner: AttemptOwner) => Promise<void>
  end: (how: NonNullable<UploadProgress['ended']>, failure?: string) => Promise<void>
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024))

/** When this server started, to the second. */
export const serverStartedAt = (): string =>
  new Date(Math.round((Date.now() - process.uptime() * 1000) / 1000) * 1000).toISOString()

const senderOf = ({ id, email }: User): AttemptOwner => ({ kind: 'sender', id, email })

/**
 * Starts recording an attempt, as its sender's. Recording never fails the attempt: a write that
 * fails is dropped.
 */
export function recordProgress(
  payload: Payload,
  sender: User,
  which: UploadProgress['which'],
): Progress {
  const started = Date.now()
  const progress: UploadProgress = {
    of: senderOf(sender),
    which,
    startedAt: new Date(started).toISOString(),
    serverStartedAt: serverStartedAt(),
    steps: [],
    ended: null,
  }
  const save = () => payload.kv.set(keyOf(progress.of), progress)
  return {
    async step(name) {
      const { rss, heapUsed } = process.memoryUsage()
      progress.steps.push({
        step: name,
        afterMs: Date.now() - started,
        memoryMb: megabytes(rss),
        heapMb: megabytes(heapUsed),
      })
      await save().catch(() => {})
    },
    async belongsTo(owner) {
      const before = keyOf(progress.of)
      progress.of = owner
      // Written first, so that a server that stops between the two still leaves the attempt.
      await save()
        .then(() => payload.kv.delete(before))
        .catch(() => {})
    },
    async end(how, failure) {
      progress.ended = how
      if (failure) progress.failure = failure
      await this.step(how)
    },
  }
}

/** The keys of the attempts this routing editor is shown: for the CMS admin, every one there is. */
async function keysShownTo(payload: Payload, user: User): Promise<string[]> {
  const centers = centersKept(user)
  if (centers === 'all') {
    return (await payload.kv.keys()).filter((key) => key.startsWith(KEY_PREFIX))
  }
  const owners: AttemptOwner[] = [
    { kind: 'shared' },
    ...centers.map((artcc) => ({ kind: 'center' as const, artcc })),
    senderOf(user),
  ]
  return owners.map(keyOf)
}

/** The last attempt of each owner this routing editor is shown, newest first. */
export async function lastAttempts(payload: Payload, user: User): Promise<UploadProgress[]> {
  const keys = await keysShownTo(payload, user).catch(() => [])
  const attempts = await Promise.all(
    keys.map((key) => payload.kv.get<UploadProgress>(key).catch(() => null)),
  )
  return attempts
    .filter((attempt) => attempt !== null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}
