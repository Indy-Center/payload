import { inflateRawSync } from 'node:zlib'

/**
 * A zip reader of our own, as far as the FAA's NASR bundle needs one: the archive held in memory,
 * its directory read from the end, and an entry stored or deflated. Zip64, encryption and archives
 * split over several files are not read. Node's `zlib` does the inflating, so nothing is installed.
 */

/** The bytes are not a zip this reader can follow. */
export class NotAZip extends Error {}

/** The most one entry may unpack to (the bundle's largest is 10.5 MB). */
const ENTRY_LIMIT_BYTES = 100 * 1024 * 1024

const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50
/** The end record's own length, and the longest comment that may follow it. */
const END_LENGTH = 22
const COMMENT_LIMIT = 0xffff

type Entry = { method: number; packed: number; unpacked: number; offset: number }

/** Where the end-of-directory record starts; it is the last thing in the file but for a comment. */
function endOfDirectory(bytes: Buffer): number {
  const lowest = Math.max(0, bytes.length - END_LENGTH - COMMENT_LIMIT)
  for (let at = bytes.length - END_LENGTH; at >= lowest; at -= 1) {
    if (bytes.readUInt32LE(at) === END_OF_DIRECTORY) return at
  }
  throw new NotAZip('No end-of-directory record.')
}

function directoryOf(bytes: Buffer): Map<string, Entry> {
  const end = endOfDirectory(bytes)
  const count = bytes.readUInt16LE(end + 10)
  let at = bytes.readUInt32LE(end + 16)
  if (count === 0xffff || at === 0xffffffff) throw new NotAZip('Zip64 is not read.')

  const entries = new Map<string, Entry>()
  for (let read = 0; read < count; read += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== DIRECTORY_ENTRY) {
      throw new NotAZip('The directory is cut short.')
    }
    const nameLength = bytes.readUInt16LE(at + 28)
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength)
    // Bit 0 of the flags marks an encrypted entry, which is left out as if it weren't there.
    if ((bytes.readUInt16LE(at + 8) & 1) === 0) {
      entries.set(name, {
        method: bytes.readUInt16LE(at + 10),
        packed: bytes.readUInt32LE(at + 20),
        unpacked: bytes.readUInt32LE(at + 24),
        offset: bytes.readUInt32LE(at + 42),
      })
    }
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)
  }
  return entries
}

/**
 * Opens a zip held in memory. `read` answers an entry's bytes by its full name, or null where the
 * zip has no such entry or it can't be unpacked.
 */
export function openZip(data: Uint8Array): { read: (name: string) => Buffer | null } {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (bytes.length < END_LENGTH) throw new NotAZip('Too short to be a zip.')
  const entries = directoryOf(bytes)

  return {
    read(name) {
      const entry = entries.get(name)
      if (!entry || entry.unpacked > ENTRY_LIMIT_BYTES) return null
      const { offset } = entry
      if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== LOCAL_HEADER) return null
      // The local header repeats the name and has extra fields of its own length.
      const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28)
      const packed = bytes.subarray(start, start + entry.packed)
      if (packed.length !== entry.packed) return null
      if (entry.method === 0) return packed
      if (entry.method !== 8) return null
      try {
        const unpacked = inflateRawSync(packed, { maxOutputLength: ENTRY_LIMIT_BYTES })
        return unpacked.length === entry.unpacked ? unpacked : null
      } catch {
        return null
      }
    },
  }
}
