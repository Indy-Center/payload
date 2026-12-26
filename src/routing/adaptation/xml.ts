import { SaxesParser } from 'saxes'
import type { Release } from './form'

/**
 * Reading an ERAM adaptation file as a stream (routing decision 0004): the airports file is 24 MB,
 * so no file is held as a tree. Each record, a child of the root element, is built on its own and
 * handed over, then dropped.
 */

/** One element of a record: its name, its own text, and the elements in it. */
export type XmlElement = { name: string; text: string; children: XmlElement[] }

/** The file is not the adaptation file it was sent as. */
export class NotThatFile extends Error {}

/** A whole file's text, or its text in pieces as it is read. */
export type XmlSource = string | AsyncIterable<string>

/** The first child element of this name, if there is one. */
export const childOf = (element: XmlElement, name: string): XmlElement | undefined =>
  element.children.find((child) => child.name === name)

/** Every child element of this name, in order. */
export const childrenOf = (element: XmlElement, name: string): XmlElement[] =>
  element.children.filter((child) => child.name === name)

/** The trimmed text of the first child element of this name, or null. */
export const textOf = (element: XmlElement, name: string): string | null =>
  childOf(element, name)?.text.trim() || null

const RELEASE_VERSION = /Local Release Version\s*:\s*(\S+)/
/** The header's date is month, day, year: `03-09-2026 14:42:55`. */
const RELEASE_DATE = /\bDate\s*:\s*(\d{2})-(\d{2})-(\d{4})\b/

/** A blob's text in pieces, decoded as UTF-8, without reading it into one string. */
export async function* textChunks(blob: Blob): AsyncIterable<string> {
  const decoder = new TextDecoder()
  for await (const bytes of blob.stream() as unknown as AsyncIterable<Uint8Array>) {
    yield decoder.decode(bytes, { stream: true })
  }
  yield decoder.decode()
}

/**
 * Reads `source` as the adaptation file whose root element is `root`, calling `onRecord` with each
 * child of the root. Answers the release its header comment names (the release is unknown where
 * the header doesn't say). Refuses, as `NotThatFile`, a file with another root or that isn't XML;
 * `kind` names the file in the refusal, such as "an ACCriteria file".
 */
export async function readRecords(
  source: XmlSource,
  { root, kind }: { root: string; kind: string },
  onRecord: (record: XmlElement) => void,
): Promise<Release> {
  const release: Release = { version: null, date: null }
  const parser = new SaxesParser()
  const open: XmlElement[] = []
  let depth = 0
  let inHeader = true

  parser.on('error', () => {
    throw new NotThatFile(`That isn't ${kind}: it isn't XML.`)
  })
  parser.on('comment', (comment) => {
    if (!inHeader) return
    release.version ??= comment.match(RELEASE_VERSION)?.[1] ?? null
    const date = comment.match(RELEASE_DATE)
    if (date) release.date ??= `${date[3]}-${date[1]}-${date[2]}`
  })
  parser.on('opentag', (tag) => {
    depth += 1
    if (depth === 1) {
      if (tag.name !== root) {
        throw new NotThatFile(`That isn't ${kind}: its root element is <${tag.name}>.`)
      }
      return
    }
    inHeader = false
    const element: XmlElement = { name: tag.name, text: '', children: [] }
    open.at(-1)?.children.push(element)
    open.push(element)
  })
  parser.on('text', (text) => {
    const element = open.at(-1)
    if (element) element.text += text
  })
  parser.on('closetag', () => {
    depth -= 1
    const element = open.pop()
    if (element && open.length === 0) onRecord(element)
  })

  if (typeof source === 'string') parser.write(source)
  else for await (const chunk of source) parser.write(chunk)
  parser.close()
  return release
}
