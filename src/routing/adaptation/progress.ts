import type { Payload } from 'payload'

/**
 * How far the last check or upload got, kept where it outlives the request and the server: each
 * step is written as it starts, on a connection of its own, so an attempt that never answers
 * still leaves the step it stopped in, with the time and the memory in use. The screen shows it.
 */

const KEY = 'adaptation-upload-progress'

export type ProgressStep = {
  step: string
  /** Milliseconds since the attempt started. */
  afterMs: number
  /** The server's memory in use, in MB: all of it, and its JavaScript heap. */
  memoryMb: number
  heapMb: number
}

export type UploadProgress = {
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
  end: (how: NonNullable<UploadProgress['ended']>, failure?: string) => Promise<void>
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024))

/** When this server started, to the second. */
export const serverStartedAt = (): string =>
  new Date(Math.round((Date.now() - process.uptime() * 1000) / 1000) * 1000).toISOString()

/** Starts recording an attempt. Recording never fails the attempt: a write that fails is dropped. */
export function recordProgress(payload: Payload, which: UploadProgress['which']): Progress {
  const started = Date.now()
  const progress: UploadProgress = {
    which,
    startedAt: new Date(started).toISOString(),
    serverStartedAt: serverStartedAt(),
    steps: [],
    ended: null,
  }
  const save = () => payload.kv.set(KEY, progress).catch(() => {})
  return {
    async step(name) {
      const { rss, heapUsed } = process.memoryUsage()
      progress.steps.push({
        step: name,
        afterMs: Date.now() - started,
        memoryMb: megabytes(rss),
        heapMb: megabytes(heapUsed),
      })
      await save()
    },
    async end(how, failure) {
      progress.ended = how
      if (failure) progress.failure = failure
      await this.step(how)
    },
  }
}

/** The last attempt recorded, or null where there has been none. */
export const lastProgress = (payload: Payload): Promise<UploadProgress | null> =>
  payload.kv.get<UploadProgress>(KEY).catch(() => null)
