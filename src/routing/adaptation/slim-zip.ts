/**
 * A zip cut down to the entries named, for the browser: the FAA's NASR bundle is about 22 MB and
 * the CMS reads ten of its files, 6 MB of it. Each entry is copied as it is packed, so nothing is
 * inflated or deflated here, and the result is a zip like any other.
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

type Entry = { name: Uint8Array; header: DataView; data: Uint8Array }

function endOfDirectory(view: DataView): number | null {
  const lowest = Math.max(0, view.byteLength - END_LENGTH - COMMENT_LIMIT)
  for (let at = view.byteLength - END_LENGTH; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) === END_OF_DIRECTORY) return at
  }
  return null
}

/** The entries named, from the zip's directory; null where one is missing or can't be followed. */
function entriesOf(bytes: Uint8Array, names: readonly string[]): Entry[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = endOfDirectory(view)
  if (end === null) return null
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  // Zip64 keeps its counts elsewhere.
  if (count === 0xffff || at === 0xffffffff) return null

  const decoder = new TextDecoder()
  const found = new Map<string, Entry>()
  for (let read = 0; read < count; read += 1) {
    if (at + DIRECTORY_LENGTH > bytes.length || view.getUint32(at, true) !== DIRECTORY_ENTRY) {
      return null
    }
    const nameLength = view.getUint16(at + 28, true)
    const name = bytes.subarray(at + DIRECTORY_LENGTH, at + DIRECTORY_LENGTH + nameLength)
    const wanted = decoder.decode(name)
    if (names.includes(wanted) && (view.getUint16(at + 8, true) & ENCRYPTED) === 0) {
      const local = view.getUint32(at + 42, true)
      if (local + LOCAL_LENGTH > bytes.length || view.getUint32(local, true) !== LOCAL_HEADER) {
        return null
      }
      const start =
        local + LOCAL_LENGTH + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const packed = view.getUint32(at + 20, true)
      if (start + packed > bytes.length) return null
      found.set(wanted, {
        name,
        header: new DataView(bytes.buffer, bytes.byteOffset + at, DIRECTORY_LENGTH),
        data: bytes.subarray(start, start + packed),
      })
    }
    at +=
      DIRECTORY_LENGTH + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  const entries = names.map((name) => found.get(name))
  return entries.every((entry) => entry !== undefined) ? entries : null
}

/**
 * A zip of only the entries named, or null where `bytes` is not a zip this can follow or lacks one
 * of them: the caller then sends the file it was given, and the CMS says what is wrong with it.
 */
export function slimZip(bytes: Uint8Array, names: readonly string[]): Uint8Array | null {
  const entries = entriesOf(bytes, names)
  if (!entries) return null

  const length = entries.reduce(
    (sum, { name, data }) =>
      sum + LOCAL_LENGTH + name.length + data.length + DIRECTORY_LENGTH + name.length,
    END_LENGTH,
  )
  const out = new Uint8Array(length)
  const view = new DataView(out.buffer)
  const offsets: number[] = []
  let at = 0
  for (const { name, header, data } of entries) {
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
    out.set(data, at + LOCAL_LENGTH + name.length)
    at += LOCAL_LENGTH + name.length + data.length
  }

  const directory = at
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
  view.setUint32(at + 12, at - directory, true)
  view.setUint32(at + 16, directory, true)
  return out
}
