/**
 * A file that is not the adaptation file it was sent as, or has nothing in it; its message is shown
 * to the uploader.
 */
export class NotThatFile extends Error {}

/** For a file of the right kind with no records: uploaded, it would only remove what is stored. */
export const noRecordsMessage = (file: string) =>
  `That ${file} has no records. Nothing was changed.`
