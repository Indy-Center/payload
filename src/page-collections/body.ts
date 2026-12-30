import type {
  CollectionSlug,
  RelationshipField,
  RelationshipFieldSingleValidation,
  RichTextFieldValidation,
} from 'payload'
import { relationship, richText } from 'payload/shared'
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

/** What a page's body may hold, and what a link in one may point at (payload decision 0007). */

/** Every collection that holds pages: what a link to a page may be a record of. */
export const PAGE_COLLECTIONS: CollectionSlug[] = ['airport-pages', 'book-pages']

const LINK_MESSAGE = 'Links start with https://.'

/**
 * What a link points at: a record of a collection that holds pages. Payload also wants the person
 * saving to be able to read it, which would stop everyone else from saving text that has the link:
 * an airport's editors where it is to a book's page, and anyone once the page is deleted.
 */
const linkedPage: RelationshipFieldSingleValidation = (value, options) => {
  const to = (value as { relationTo?: CollectionSlug } | null | undefined)?.relationTo
  const holdsPages = to !== undefined && PAGE_COLLECTIONS.includes(to)
  return relationship(value, holdsPages ? { ...options, filterOptions: undefined } : options)
}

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

type LinkFields = { linkType?: unknown; url?: unknown }
type LexicalNode = { type?: string; fields?: LinkFields; children?: LexicalNode[] }

/**
 * An `https` address, or a record, so that the link follows a page when its path changes. That the
 * record is one of the editor's collections is Payload's own check.
 */
const linkIsAllowed = (link: LinkFields | undefined): boolean =>
  link?.linkType === 'internal' || (typeof link?.url === 'string' && isHttpsLink(link.url))

const linksAreAllowed = (nodes: LexicalNode[]): boolean =>
  nodes.every(
    ({ type, fields, children }) =>
      ((type !== 'link' && type !== 'autolink') || linkIsAllowed(fields)) &&
      linksAreAllowed(children ?? []),
  )

/** Checked here, not on the link's own field: Lexical reports only which field is wrong. */
export const linksToPagesOrHttps: RichTextFieldValidation = (value, options) =>
  linksAreAllowed((value as { root?: LexicalNode } | null | undefined)?.root?.children ?? [])
    ? richText(value, options)
    : LINK_MESSAGE
