/**
 * A zip cut down to the entries named, for the browser: the FAA's NASR bundle is about 22 MB and
 * the CMS reads eleven of its files, 6 MB of it. Each entry is copied as it is packed, so nothing of
 * the bundle is inflated or deflated here, and the result is a zip like any other. Only the zip's
 * directory and the entries wanted are read from the file, so a large one is not loaded whole.
 *
 * The FAA's whole 28-day subscription, a zip of several hundred MB, holds the bundle as a zip
 * inside it (`CSV_Data/<cycle>_CSV.zip`); given that, the bundle is taken out of it first. A file
 * that is neither is refused here, with nothing sent.
 */

const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50
const END_LENGTH = 22
const COMMENT_LIMIT = 0xffff
const DIRECTORY_LENGTH = 46
const LOCAL_LENGTH = 30
/** Flag bit 0 marks an encrypted entry; bit 3, sizes that follow the data and not the header. */
const ENCRYPTED = 1
const SIZES_FOLLOW = 8
const STORED = 0
const DEFLATED = 8

/** The bundle inside the whole subscription. */
const BUNDLE_IN_SUBSCRIPTION = /(^|\/)CSV_Data\/[^/]+_CSV\.zip$/i

type Entry = {
  name: Uint8Array
  /** The entry's directory record, without its name. */
  header: DataView
  method: number
  packed: number
  /** Where its local header starts. */
  local: number
}

export type SlimZip = { zip: Uint8Array<ArrayBuffer> } | { refusal: string }

const viewOf = async (blob: Blob, from: number, to: number) =>
  new DataView(await blob.slice(from, to).arrayBuffer())

/** The zip's entries by name, but for encrypted ones; null where `blob` isn't a zip to follow. */
async function directoryOf(blob: Blob): Promise<Map<string, Entry> | null> {
  if (blob.size < END_LENGTH) return null
  const tailStart = Math.max(0, blob.size - END_LENGTH - COMMENT_LIMIT)
  const tail = await viewOf(blob, tailStart, blob.size)
  let end = tail.byteLength - END_LENGTH
  while (end >= 0 && tail.getUint32(end, true) !== END_OF_DIRECTORY) end -= 1
  if (end < 0) return null
  const count = tail.getUint16(end + 10, true)
  const length = tail.getUint32(end + 12, true)
  const start = tail.getUint32(end + 16, true)
  // Zip64 keeps its counts elsewhere.
  if (count === 0xffff || start === 0xffffffff || start + length > blob.size) return null

  const view = await viewOf(blob, start, start + length)
  const decoder = new TextDecoder()
  const entries = new Map<string, Entry>()
  let at = 0
  for (let read = 0; read < count; read += 1) {
    if (at + DIRECTORY_LENGTH > length || view.getUint32(at, true) !== DIRECTORY_ENTRY) return null
    const nameLength = view.getUint16(at + 28, true)
    const name = new Uint8Array(view.buffer, at + DIRECTORY_LENGTH, nameLength)
    if ((view.getUint16(at + 8, true) & ENCRYPTED) === 0) {
      entries.set(decoder.decode(name), {
        name,
        header: new DataView(view.buffer, at, DIRECTORY_LENGTH),
        method: view.getUint16(at + 10, true),
        packed: view.getUint32(at + 20, true),
        local: view.getUint32(at + 42, true),
      })
    }
    at +=
      DIRECTORY_LENGTH + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return entries
}

/** An entry's bytes as they are packed; null where the zip is cut short. */
async function packedOf(blob: Blob, { local, packed }: Entry): Promise<Blob | null> {
  if (local + LOCAL_LENGTH > blob.size) return null
  const header = await viewOf(blob, local, local + LOCAL_LENGTH)
  if (header.getUint32(0, true) !== LOCAL_HEADER) return null
  const start = local + LOCAL_LENGTH + header.getUint16(26, true) + header.getUint16(28, true)
  return start + packed <= blob.size ? blob.slice(start, start + packed) : null
}

/** An entry unpacked; null where it can't be. */
async function unpackedOf(blob: Blob, entry: Entry): Promise<Blob | null> {
  const packed = await packedOf(blob, entry)
  if (!packed || entry.method === STORED) return packed
  if (entry.method !== DEFLATED) return null
  try {
    const inflated = packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return await new Response(inflated).blob()
  } catch {
    return null
  }
}

/** A zip of the entries named, each as it is packed in `blob`; null where one is cut short. */
async function zipOf(
  blob: Blob,
  directory: ReadonlyMap<string, Entry>,
  names: readonly string[],
): Promise<Uint8Array<ArrayBuffer> | null> {
  const entries = names.map((name) => directory.get(name)!)
  const data: Uint8Array[] = []
  for (const entry of entries) {
    const packed = await packedOf(blob, entry)
    if (!packed) return null
    data.push(new Uint8Array(await packed.arrayBuffer()))
  }

  const length = entries.reduce(
    (sum, { name }, index) =>
      sum + LOCAL_LENGTH + name.length + data[index].length + DIRECTORY_LENGTH + name.length,
    END_LENGTH,
  )
  const out = new Uint8Array(length)
  const view = new DataView(out.buffer)
  const offsets: number[] = []
  let at = 0
  entries.forEach(({ name, header }, index) => {
    offsets.push(at)
    view.setUint32(at, LOCAL_HEADER, true)
    view.setUint16(at + 4, header.getUint16(6, true), true) // version needed
    // The sizes are written in this header, taken from the directory.
    view.setUint16(at + 6, header.getUint16(8, true) & ~SIZES_FOLLOW, true)
    view.setUint16(at + 8, header.getUint16(10, true), true) // method
    view.setUint32(at + 10, header.getUint32(12, true), true) // time and date
    view.setUint32(at + 14, header.getUint32(16, true), true) // checksum
    view.setUint32(at + 18, header.getUint32(20, true), true) // packed size
    view.setUint32(at + 22, header.getUint32(24, true), true) // unpacked size
    view.setUint16(at + 26, name.length, true)
    out.set(name, at + LOCAL_LENGTH)
    out.set(data[index], at + LOCAL_LENGTH + name.length)
    at += LOCAL_LENGTH + name.length + data[index].length
  })

  const start = at
  entries.forEach(({ name, header }, index) => {
    out.set(new Uint8Array(header.buffer, header.byteOffset, DIRECTORY_LENGTH), at)
    view.setUint16(at + 8, header.getUint16(8, true) & ~SIZES_FOLLOW, true)
    view.setUint16(at + 30, 0, true) // no extra field
    view.setUint16(at + 32, 0, true) // no comment
    view.setUint16(at + 34, 0, true) // one file, not a set of disks
    view.setUint32(at + 42, offsets[index], true)
    out.set(name, at + DIRECTORY_LENGTH)
    at += DIRECTORY_LENGTH + name.length
  })

  view.setUint32(at, END_OF_DIRECTORY, true)
  view.setUint16(at + 8, entries.length, true)
  view.setUint16(at + 10, entries.length, true)
  view.setUint32(at + 12, at - start, true)
  view.setUint32(at + 16, start, true)
  return out
}

/** The message for a file that isn't the bundle: the CMS's own, and what to choose instead. */
export const notTheBundle = (missing: string): string =>
  `That is not a NASR CSV bundle: ${missing} is missing. Choose the CSV zip from the FAA’s ` +
  `28-day subscription (CSV_Data/…_CSV.zip), or the whole subscription zip. Nothing was sent.`

/**
 * A zip of only the entries named, from the bundle or from the whole subscription that holds it;
 * or a refusal, where the file is neither.
 */
export async function slimZip(file: Blob, names: readonly string[]): Promise<SlimZip> {
  const refusal = { refusal: notTheBundle(names[0]) }
  const directory = await directoryOf(file)
  if (!directory) return refusal
  const missing = names.find((name) => !directory.has(name))
  if (missing === undefined) {
    const zip = await zipOf(file, directory, names)
    return zip ? { zip } : refusal
  }

  const inside = [...directory].find(([name]) => BUNDLE_IN_SUBSCRIPTION.test(name))?.[1]
  const bundle = inside && (await unpackedOf(file, inside))
  const within = bundle && (await directoryOf(bundle))
  if (!bundle || !within) return { refusal: notTheBundle(missing) }
  const stillMissing = names.find((name) => !within.has(name))
  if (stillMissing !== undefined) return { refusal: notTheBundle(stillMissing) }
  const zip = await zipOf(bundle, within, names)
  return zip ? { zip } : refusal
}
