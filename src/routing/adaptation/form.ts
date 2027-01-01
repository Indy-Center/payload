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

const XML = '.xml,text/xml,application/xml'

/**
 * The adaptation files the screen takes, each optional, in the order an upload processes them
 * (routing 0004). `name` is what
 * the screen calls the file, and the name of its form field: the file's own name, but for `nasr`,
 * the FAA's NASR CSV bundle, whose zip is named for its cycle (ict 0024). `accept` is the kinds of file its
 * input offers. A `shared` file is one for every center, which only Indy Center's routing editors
 * upload (ict 0033); the others are each a center's own.
 */
export const ADAPTATION_FILES = [
  { key: 'airport', name: 'Airport.xml', accept: XML, shared: true },
  { key: 'accriteria', name: 'ACCriteria.xml', accept: XML, shared: true },
  { key: 'ierrcriteria', name: 'IERRCriteria.xml', accept: XML, shared: true },
  { key: 'adar', name: 'ADAR.xml', accept: XML, shared: false },
  { key: 'adr', name: 'ADR.xml', accept: XML, shared: false },
  { key: 'nasr', name: 'NASR CSV bundle (.zip)', accept: '.zip,application/zip', shared: true },
  { key: 'cdrs', name: 'codedswap_db.csv', accept: '.csv,text/csv', shared: true },
] as const

/**
 * The files of the NASR bundle the CMS reads, in the order a missing one is reported. The screen
 * sends a zip of only these.
 */
export const NASR_FILES = [
  'FIX_BASE.csv',
  'NAV_BASE.csv',
  'APT_BASE.csv',
  'ARB_SEG.csv',
  'AWY_SEG_ALT.csv',
  'DP_BASE.csv',
  'DP_RTE.csv',
  'DP_APT.csv',
  'STAR_BASE.csv',
  'STAR_RTE.csv',
  'CDR.csv',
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

/** The form field a file is sent in, which is also the path of a refusal about it. */
export const fieldOf = (key: AdaptationFileKey): string =>
  ADAPTATION_FILES.find((file) => file.key === key)!.name

/**
 * The files that are each a center's own. The `adaptation-data` Global records their releases in a
 * list, one for each center and file.
 */
export const CENTER_FILES = [
  { key: 'adar', name: 'ADAR.xml' },
  { key: 'adr', name: 'ADR.xml' },
] as const satisfies readonly { key: AdaptationFileKey; name: string }[]

export type CenterFileKey = (typeof CENTER_FILES)[number]['key']

/**
 * What every center shares that the `adaptation-data` Global records a release for, each a group
 * under its key, in the order the screen lists them: ERAM's files by name, then each thing the NASR
 * bundle supplies. The CDRs come from the bundle or from the CDR file alone.
 */
export const RELEASES = [
  { key: 'airport', name: 'Airport.xml' },
  { key: 'accriteria', name: 'ACCriteria.xml' },
  { key: 'ierrcriteria', name: 'IERRCriteria.xml' },
  { key: 'fixes', name: 'Fixes' },
  { key: 'airways', name: 'Airways' },
  { key: 'departureProcedures', name: 'Departure procedures' },
  { key: 'arrivalProcedures', name: 'Arrival procedures' },
  { key: 'cdrs', name: 'CDRs' },
] as const

export type ReleaseKey = (typeof RELEASES)[number]['key']

export const NOT_ALLOWED_MESSAGE = 'Only a routing editor may upload adaptation data.'
/** Why someone may not upload these shared files. */
export const sharedFilesMessage = (names: readonly string[]) =>
  `Only Indy Center's routing editors upload ${new Intl.ListFormat('en-GB').format(names)}.`
export const FILL_DETAILS_MESSAGE =
  "Only Indy Center's routing editors fill airports' missing details."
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
  /** The file's records that are stored and the v1 reads don't serve; absent where none. */
  leftOut?: LeftOut[]
}

/** How many of a file's records the v1 reads leave out for one reason. */
export type LeftOut = { reason: string; count: number }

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

/**
 * The collections the NASR bundle fills, in the order the screen reports them, with its labels.
 * Each key is also the collection's group in `RELEASES`.
 */
export const NASR_PARTS = [
  { key: 'fixes', label: 'Fixes' },
  { key: 'airways', label: 'Airways' },
  { key: 'departureProcedures', label: 'Departure procedures' },
  { key: 'arrivalProcedures', label: 'Arrival procedures' },
  { key: 'cdrs', label: 'CDRs' },
] as const satisfies readonly { key: ReleaseKey; label: string }[]

export type NasrPart = (typeof NASR_PARTS)[number]['key']
/** The parts that only the bundle supplies. */
export type NavigationPart = Exclude<NasrPart, 'cdrs'>

/** One collection's part of the bundle's report. */
export type NasrPartReport = Pick<FileReport, 'records' | 'notes'>

/** What the NASR bundle did to the airports the CMS holds (payload decision 0007). */
export type NasrAirportsReport = {
  /** How many had their kind or use set or changed. */
  updated: number
  /** How many the first upload showed to pilots; null for every later one. */
  switchedOn: number | null
  /** After the first: the codes of ZID's public-use airports that pilots aren't shown. */
  notShown: string[]
}

/** The lines the screen shows for that. */
export const airportLines = ({ updated, switchedOn, notShown }: NasrAirportsReport): string[] => [
  `Airports: ${updated} kinds and uses updated`,
  ...(switchedOn === null ? [] : [`Shown to pilots: ${switchedOn} airports switched on.`]),
  ...(notShown.length === 0
    ? []
    : [`Public-use airports in ZID not shown to pilots: ${notShown.join(', ')}.`]),
]

/**
 * What the NASR bundle did: the one file fills five collections, with a report for each, and sets
 * the airports' kinds and uses. It has none for the CDRs where the CDR file was sent with it,
 * which is then the one written.
 */
export type NasrReport = { release: Release } & Record<NavigationPart, NasrPartReport> & {
    cdrs?: NasrPartReport
    airports: NasrAirportsReport
  }

/** A report for each file sent; the bundle's is the one of another shape. */
type FileReports = { [Key in AdaptationFileKey]?: Key extends 'nasr' ? NasrReport : FileReport }

/** The answer to a check or an upload: a report for each file sent. */
export type AdaptationReport = {
  dryRun: boolean
  files: FileReports
  /** The lookup that followed an upload of Airport.xml; never in a check's answer. */
  details?: DetailsReport
}

type TitledReport = { title: string; report: FileReport }

/**
 * The reports the screen shows, each under its title, in the order of `ADAPTATION_FILES`: one for
 * each file sent, and one for each of the bundle's collections, which share its release.
 */
export function titledReports(files: FileReports): TitledReport[] {
  return ADAPTATION_FILES.flatMap(({ key, name }): TitledReport[] => {
    if (key !== 'nasr') {
      const report = files[key]
      return report ? [{ title: name, report }] : []
    }
    const bundle = files.nasr
    if (!bundle) return []
    return NASR_PARTS.flatMap((part) => {
      const report = bundle[part.key]
      return report ? [{ title: part.label, report: { release: bundle.release, ...report } }] : []
    })
  })
}
