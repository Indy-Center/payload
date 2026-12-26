/**
 * What the adaptation upload screen and its endpoints share, and the browser may load: where the
 * screen is, where it sends the form, the files it takes and the report it gets back (routing
 * decision 0004). Nothing here reads files or the database.
 */

/** The upload screen, under the admin route. */
export const ADAPTATION_UPLOAD_PATH = '/adaptation-upload'

/** The endpoints the screen posts its form to, under the API route. */
export const ADAPTATION_ENDPOINTS = {
  check: '/routing/adaptation-upload/check',
  upload: '/routing/adaptation-upload',
  fillDetails: '/routing/airports/fill-details',
} as const

export const FETCH_FAILED_MESSAGE =
  'Airport details could not be fetched. Use Fill missing details to try again.'

/**
 * The adaptation files the screen takes, each optional, in the order an upload processes them
 * (0004). Each is a form field of its name, and a group of the `adaptation-data` Global under its
 * key. `nasr` is the FAA's NASR CSV bundle, the zip as the FAA publishes it (ict 0024).
 */
export const ADAPTATION_FILES = [
  { key: 'airport', name: 'Airport.xml' },
  { key: 'accriteria', name: 'ACCriteria.xml' },
  { key: 'ierrcriteria', name: 'IERRCriteria.xml' },
  { key: 'adar', name: 'ADAR.xml' },
  { key: 'adr', name: 'ADR.xml' },
  { key: 'nasr', name: 'NASR CSV bundle (.zip)' },
  { key: 'cdrs', name: 'codedswap_db.csv' },
] as const

/** The most one file may weigh (the NASR bundle is about 22 MB, `Airport.xml` 24 MB). */
export const UPLOAD_LIMIT_BYTES = 100 * 1024 * 1024
export const TOO_LARGE_MESSAGE = 'That upload is larger than 100 MB.'
/** The most the files of one upload may weigh together. */
export const REQUEST_LIMIT_BYTES = 250 * 1024 * 1024
export const REQUEST_TOO_LARGE_MESSAGE = 'Those files are larger than 250 MB together.'

/** Why files of these sizes can't be uploaded together, or null where they can. */
export function sizeRefusal(sizes: readonly number[]): string | null {
  if (sizes.some((size) => size > UPLOAD_LIMIT_BYTES)) return TOO_LARGE_MESSAGE
  const total = sizes.reduce((sum, size) => sum + size, 0)
  return total > REQUEST_LIMIT_BYTES ? REQUEST_TOO_LARGE_MESSAGE : null
}

export type AdaptationFileKey = (typeof ADAPTATION_FILES)[number]['key']

/** The keys of every file the `adaptation-data` Global records a release for. */
export const RELEASE_KEYS = [
  'accriteria',
  'airport',
  'adar',
  'ierrcriteria',
  'adr',
  'nasr',
  'cdrs',
] as const

export const NOT_ALLOWED_MESSAGE = 'Only a routing editor may upload adaptation data.'
export const NO_FILE_MESSAGE = 'Choose at least one file.'

/** A file's release, from its header comment; null where the header doesn't say. */
export type Release = { version: string | null; date: string | null }

/** What an upload did, or a check would do, to the records one file supplies. */
export type RecordReport = {
  /** Codes of records the file adds; for a file with many records, only how many. */
  added: string[] | number
  /** Codes of records whose stored values the file replaces; for fixes, how many. */
  changed: string[] | number
  /** Codes of records the file leaves as they are; for a file with many records, how many. */
  unchanged: string[] | number
  /** Of `changed`, the codes of records edited by hand since the last upload. */
  editedByHand: string[]
  /**
   * Codes of records the file no longer has, which an upload deletes; for fixes, how many. Absent
   * for a file that never deletes.
   */
  removed?: string[] | number
  /** How many of the file's records are not kept. */
  skipped: number
}

export type FileReport = {
  release: Release
  records: RecordReport
  /** Airports ADAR.xml or ADR.xml names that the CMS lacked, created with no details. */
  airportsCreated?: string[]
  /** What the file holds that the reader should know of, a line each; absent where nothing. */
  notes?: string[]
}

/** What the OurAirports lookup did, for an upload of Airport.xml and for Fill missing details. */
export type DetailsReport = {
  /** False when the list could not be fetched; `message` then says so and nothing was filled. */
  fetched: boolean
  message?: string
  /** How many airports had at least one empty detail filled. */
  filled: number
  /** How many airports still have no name. */
  missingName: number
  /** Values not filled because another airport already holds them, one line each. */
  skipped: string[]
}

/** The collections the NASR bundle fills, in the order the screen reports them, with its labels. */
export const NASR_PARTS = [
  { key: 'fixes', label: 'Fixes' },
  { key: 'airways', label: 'Airways' },
  { key: 'departureProcedures', label: 'Departure procedures' },
  { key: 'arrivalProcedures', label: 'Arrival procedures' },
] as const

/** One collection's part of the bundle's report. */
export type NasrPartReport = Pick<FileReport, 'records' | 'notes'>

/** What the NASR bundle did: the one file fills four collections, with a report for each. */
export type NasrReport = { release: Release } & Record<
  (typeof NASR_PARTS)[number]['key'],
  NasrPartReport
>

/** The answer to a check or an upload: a report for each file sent. */
export type AdaptationReport = {
  dryRun: boolean
  files: Partial<Record<Exclude<AdaptationFileKey, 'nasr'>, FileReport>> & { nasr?: NasrReport }
  /** The lookup that followed an upload of Airport.xml; never in a check's answer. */
  details?: DetailsReport
}
