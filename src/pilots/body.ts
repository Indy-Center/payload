import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { hasText } from '@payloadcms/richtext-lexical/shared'
import type { CollectionSlug, PayloadRequest } from 'payload'
import { publishedBookPages } from '@/books/newest-revisions'
import { idOf } from '@/courseware/ids'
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

type RecordId = string | { id: string } | null
type Node = {
  type?: string
  children?: Node[]
  /** An upload's file. */
  value?: RecordId
  fields?: {
    linkType?: string
    doc?: { relationTo: CollectionSlug; value: RecordId } | null
  } | null
}

/** An `autolink` too: the editor makes none to a page, but a save through the API may. */
const isPageLink = ({ type, fields }: Node) =>
  (type === 'link' || type === 'autolink') && fields?.linkType === 'internal'

const everyNode = (nodes: Node[]): Node[] =>
  nodes.flatMap((node) => [node, ...everyNode(node.children ?? [])])

/** The pages these nodes link to, as a lookup that gives null for one readers don't have. */
async function loadLinkedPages(req: PayloadRequest, nodes: Node[]) {
  const docs = nodes.filter(isPageLink).flatMap(({ fields }) => fields?.doc ?? [])
  const found = new Map<string, Map<string, LinkedPage>>()
  for (const [collection, findPages] of Object.entries(LINKED)) {
    const ids = docs
      .filter(({ relationTo }) => relationTo === collection)
      .flatMap(({ value }) => idOf(value) ?? [])
    if (ids.length > 0) found.set(collection, await findPages(req, [...new Set(ids)]))
  }
  return ({ fields }: Node): LinkedPage | null => {
    const doc = fields?.doc
    return (doc && found.get(doc.relationTo)?.get(idOf(doc.value) ?? '')) || null
  }
}

export async function fillBody(
  req: PayloadRequest,
  stored: object | null | undefined,
): Promise<SerializedEditorState | null> {
  const root = (stored as { root?: Node } | null | undefined)?.root
  if (!root) return null
  const nodes = everyNode([root])
  const imageOf = await loadImages(
    req,
    nodes.filter(({ type }) => type === 'upload').map(({ value }) => value),
  )
  const pageOf = await loadLinkedPages(req, nodes)

  /** The node filled in; none when its file is gone, and its words when its page isn't served. */
  const fill = (node: Node): object[] => {
    if (node.type === 'upload') {
      const value = imageOf(node.value)
      return value ? [{ ...node, value }] : []
    }
    const children = node.children?.flatMap(fill)
    if (isPageLink(node)) {
      const value = pageOf(node)
      if (!value) return children ?? []
      const doc = { relationTo: node.fields!.doc!.relationTo, value }
      return [{ ...node, fields: { ...node.fields, doc }, children }]
    }
    return [children ? { ...node, children } : node]
  }

  const [filled] = fill(root)
  const state = { root: filled } as unknown as SerializedEditorState
  return hasText(state) ? state : null
}
