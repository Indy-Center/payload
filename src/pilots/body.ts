import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { hasText } from '@payloadcms/richtext-lexical/shared'
import type { CollectionSlug, PayloadRequest } from 'payload'
import { publishedBookPages } from '@/books/newest-revisions'
import { isHttpsLink } from '@/courseware/https-link'
import { recordIdOf } from '@/courseware/ids'
import type { LinkedPage } from './document'
import { loadImages } from './images'

/**
 * Fills in a stored rich text for the library: an airport's history, or the body of an airport's
 * page or a book's. It is read with `depth: 0`, or from a book's revision, so that uploads and links
 * are ids, and only what a page draws is put in.
 */

/** Of these pages of one collection, those readers have, by id. */
type FindPages = (req: PayloadRequest, ids: string[]) => Promise<Map<string, LinkedPage>>

const publishedAirportPages: FindPages = async (req, ids) => {
  const { docs } = await req.payload.find({
    collection: 'airport-pages',
    where: { and: [{ id: { in: ids } }, { _status: { equals: 'published' } }] },
    select: { title: true, path: true },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })
  // Never empty: every save sets the path.
  return new Map(docs.map(({ id, title, path }) => [id, { path: path!, title }]))
}

/**
 * The collections a link may lead to a page of, each with how its pages are found: every one of
 * `PAGE_COLLECTIONS`. A link to anything else is served as its words alone.
 */
const LINKED: Partial<Record<CollectionSlug, FindPages>> = {
  'airport-pages': publishedAirportPages,
  'book-pages': publishedBookPages,
}

/**
 * What is stored is whatever a save through the API sent, which the editor's own checks don't all
 * see, so nothing in a node is taken to have the type it should: a read must answer all the same.
 */
type Stored = Record<string, unknown>
const isRecord = (value: unknown): value is Stored =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether something among a node's children can be served as a node. */
const isNode = (value: unknown): value is Stored =>
  isRecord(value) &&
  typeof value.type === 'string' &&
  (value.type !== 'text' || typeof value.text === 'string')

const childrenOf = ({ children }: Stored): Stored[] =>
  Array.isArray(children) ? children.filter(isNode) : []

const everyNode = (nodes: Stored[]): Stored[] =>
  nodes.flatMap((node) => [node, ...everyNode(childrenOf(node))])

/** An `autolink` too: the editor makes none, but a save through the API may. */
const isLink = ({ type }: Stored) => type === 'link' || type === 'autolink'

const fieldsOf = ({ fields }: Stored): Stored => (isRecord(fields) ? fields : {})

/** The page a link's fields name, if they are a page link's and could name one. */
function pageNamed({ linkType, doc }: Stored): { relationTo: string; id: string } | null {
  if (linkType !== 'internal' || !isRecord(doc)) return null
  const { relationTo, value } = doc
  const id = recordIdOf(value)
  return typeof relationTo === 'string' && id !== null ? { relationTo, id } : null
}

type ServedPage = { relationTo: string; value: LinkedPage }

/** The pages these nodes link to, by their fields: null for one readers don't have. */
async function loadLinkedPages(req: PayloadRequest, nodes: Stored[]) {
  const named = nodes.filter(isLink).flatMap((node) => pageNamed(fieldsOf(node)) ?? [])
  const found = new Map<string, ServedPage>()
  for (const [relationTo, findPages] of Object.entries(LINKED)) {
    const ids = named.filter((page) => page.relationTo === relationTo).map(({ id }) => id)
    if (ids.length === 0) continue
    for (const [id, value] of await findPages(req, [...new Set(ids)]))
      found.set(`${relationTo} ${id}`, { relationTo, value })
  }
  return (fields: Stored): ServedPage | null => {
    const page = pageNamed(fields)
    return (page && found.get(`${page.relationTo} ${page.id}`)) ?? null
  }
}

export async function fillBody(
  req: PayloadRequest,
  stored: object | null | undefined,
): Promise<SerializedEditorState | null> {
  const root = (stored as { root?: unknown } | null | undefined)?.root
  if (!isRecord(root)) return null
  const nodes = everyNode(childrenOf(root))
  const imageOf = await loadImages(
    req,
    nodes.filter(({ type }) => type === 'upload').map(({ value }) => value),
  )
  const pageOf = await loadLinkedPages(req, nodes)

  /**
   * A link's fields as served, or null when it leads nowhere readers can go. A link to an address
   * may have a page stored as well, which is never served: it would tell of a page they don't have.
   */
  const fillLink = (stored: Stored): object | null => {
    const { doc: _, ...fields } = stored
    if (fields.linkType === 'internal') {
      const doc = pageOf(stored)
      return doc && { ...fields, doc }
    }
    const { url } = fields
    return typeof url === 'string' && isHttpsLink(url) ? { ...fields, linkType: 'custom' } : null
  }

  /** The node filled in; none when its file is gone, and its words when its link isn't served. */
  const fill = (node: Stored): object[] => {
    if (node.type === 'upload') {
      const value = imageOf(node.value)
      return value ? [{ ...node, value }] : []
    }
    const children = childrenOf(node).flatMap(fill)
    if (isLink(node)) {
      const fields = fillLink(fieldsOf(node))
      return fields ? [{ ...node, fields, children }] : children
    }
    return ['children' in node ? { ...node, children } : node]
  }

  const filled = { ...root, children: childrenOf(root).flatMap(fill) }
  const state = { root: filled } as unknown as SerializedEditorState
  return hasText(state) ? state : null
}
