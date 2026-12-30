import type {
  CollectionSlug,
  PayloadRequest,
  RelationshipField,
  RelationshipFieldSingleValidation,
  RichTextFieldValidation,
} from 'payload'
import { richText } from 'payload/shared'
import {
  BoldFeature,
  EXPERIMENTAL_TableFeature,
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  lexicalEditor,
  LinkFeature,
  OrderedListFeature,
  ParagraphFeature,
  UnorderedListFeature,
  UploadFeature,
} from '@payloadcms/richtext-lexical'
import { isHttpsLink } from '@/courseware/https-link'
import { isRecordId } from '@/courseware/ids'

/** What a page's body may hold, and what a link in one may point at (payload decision 0007). */

/** Every collection that holds pages: what a link to a page may be a record of. */
export const PAGE_COLLECTIONS: CollectionSlug[] = ['airport-pages', 'book-pages']

const LINK_MESSAGE = 'Links start with https://.'

const NO_PAGE_MESSAGE = "A link points to a page that doesn't exist."

const NO_PICTURE_MESSAGE = "The text has a picture that doesn't exist."

/**
 * Whether a link to a page has one; `linksToPagesOrHttps` checks which. Payload's own check wants
 * the person saving to be able to read it, which would stop everyone else from saving text that
 * has the link: an airport's editors where it is to a book's page, and anyone once the page is
 * deleted.
 */
const linkedPage: RelationshipFieldSingleValidation = (value, { req }) =>
  value ? true : req.t('validation:required')

/** Links to a page or an `https` address, for any editor whose field `linksToPagesOrHttps` checks. */
export const pageLinks = () =>
  LinkFeature({
    enabledCollections: PAGE_COLLECTIONS,
    // A typed email address or http:// address stays text, not a link the save would refuse.
    disableAutoLinks: true,
    fields: ({ defaultFields }) =>
      defaultFields.map((field) =>
        field.name === 'doc' && field.type === 'relationship'
          ? ({ ...field, validate: linkedPage } as RelationshipField)
          : field,
      ),
  })

/** Prose, images from the public media store, tables, and links; no lesson plan blocks. */
export const pageBodyEditor = lexicalEditor({
  features: [
    ParagraphFeature(),
    HeadingFeature({ enabledHeadingSizes: ['h2', 'h3', 'h4'] }),
    BoldFeature(),
    ItalicFeature(),
    UnorderedListFeature(),
    OrderedListFeature(),
    pageLinks(),
    UploadFeature({ enabledCollections: ['media'] }),
    EXPERIMENTAL_TableFeature(),
    InlineToolbarFeature(),
  ],
})

type LinkFields = { linkType?: unknown; url?: unknown; doc?: unknown }
type LexicalNode = {
  type?: string
  fields?: LinkFields
  value?: unknown
  children?: LexicalNode[]
}

const everyNode = (nodes: LexicalNode[]): LexicalNode[] =>
  nodes.flatMap((node) => [node, ...everyNode(node.children ?? [])])

const nodesIn = (text: unknown, ...types: string[]) =>
  everyNode((text as { root?: LexicalNode } | null | undefined)?.root?.children ?? []).filter(
    ({ type }) => types.includes(type!),
  )

const linksIn = (text: unknown) => nodesIn(text, 'link', 'autolink').map(({ fields }) => fields)

/** An `https` address, or a record, so that the link follows a page when its path changes. */
const linkIsAllowed = (link: LinkFields | undefined): boolean =>
  link?.linkType === 'internal' || (typeof link?.url === 'string' && isHttpsLink(link.url))

/** A record a text names: a link's page, or a picture. */
type Named = { relationTo: CollectionSlug; value: string }

/** The records a text's links have, a link to an address among them: Payload reads that one too. */
const recordsLinked = (text: unknown): unknown[] =>
  linksIn(text).flatMap((link) => (link?.doc == null ? [] : [link.doc]))

const picturesIn = (text: unknown): unknown[] =>
  nodesIn(text, 'upload').map(({ value }) => ({ relationTo: 'media', value }))

/** The database refuses to look up a value that is no id, and with it every read of the text. */
const mayExist = (named: unknown): named is Named => isRecordId((named as Partial<Named>).value)

const isOfPage = ({ relationTo }: Named) => PAGE_COLLECTIONS.includes(relationTo)

const keyOf = ({ relationTo, value }: Named) => `${relationTo} ${value}`

/** Those of the records that are gone or never were, whoever may read the others. */
async function missingAmong(records: Named[], req: PayloadRequest): Promise<Named[]> {
  const found = new Set<string>()
  for (const collection of new Set(records.map(({ relationTo }) => relationTo))) {
    const ids = records.filter((each) => each.relationTo === collection).map(({ value }) => value)
    const { docs } = await req.payload.find({
      collection,
      where: { id: { in: ids } },
      select: {},
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
    for (const { id } of docs) found.add(keyOf({ relationTo: collection, value: String(id) }))
  }
  return records.filter((each) => !found.has(keyOf(each)))
}

/**
 * The links and pictures a record's text already has, in the record or a version kept of it, so
 * that restoring one counts. Read here, because the form's own check isn't told what was stored.
 */
async function namedAlready({
  collectionSlug,
  id,
  name,
  req,
}: Parameters<RichTextFieldValidation>[1]): Promise<Set<string>> {
  if (id === undefined || !collectionSlug) return new Set()
  const collection = collectionSlug as CollectionSlug
  const { db } = req.payload
  const record = await db.findOne<Record<string, unknown> & { id: string }>({
    collection,
    where: { id: { equals: id } },
    req,
  })
  const { docs: versions } = req.payload.collections[collection].config.versions
    ? await db.findVersions<Record<string, unknown>>({
        collection,
        where: { parent: { equals: id } },
        limit: 0,
        pagination: false,
        req,
      })
    : { docs: [] }
  const texts = [record?.[name], ...versions.map(({ version }) => version[name])]
  const named = texts.flatMap((text) => [...recordsLinked(text), ...picturesIn(text)])
  return new Set(named.filter(mayExist).map(keyOf))
}

/**
 * Every one of these exists, but for one already stored: it may have been deleted since, and the
 * text around it can still be saved.
 */
async function allExist(
  records: Named[],
  options: Parameters<RichTextFieldValidation>[1],
): Promise<boolean> {
  const missing = await missingAmong(records, options.req)
  if (missing.length === 0) return true
  const stored = await namedAlready(options)
  return missing.every((each) => stored.has(keyOf(each)))
}

/**
 * Checked here, not on the link's own field: Lexical reports only which field is wrong. Pictures
 * are too: Payload lets through one whose value is no id.
 */
export const linksToPagesOrHttps: RichTextFieldValidation = async (value, options) => {
  if (!linksIn(value).every(linkIsAllowed)) return LINK_MESSAGE
  const valid = await richText(value, options)
  if (valid !== true) return valid
  const pages = recordsLinked(value)
  if (!pages.every(mayExist) || !pages.every(isOfPage) || !(await allExist(pages, options)))
    return NO_PAGE_MESSAGE
  const pictures = picturesIn(value)
  return pictures.every(mayExist) && (await allExist(pictures, options)) ? true : NO_PICTURE_MESSAGE
}
