import type {
  CollectionConfig,
  CollectionSlug,
  Field,
  NumberField,
  TextareaFieldValidation,
  TextFieldSingleValidation,
  Where,
} from 'payload'
import { number, text } from 'payload/shared'
import { hasText } from '@/has-text'
import { isWhole, WHOLE_NUMBER_MESSAGE } from '@/routing/route'
import { slugify } from '@/slugify'
import { linksToPagesOrHttps, pageBodyEditor } from './body'
import { pageVersions } from './versions'

/**
 * What every collection of pages shares (payload decision 0007). A collection adds its own fields,
 * labels and access around it.
 */

const MOST_SUMMARY = 300
const SLUG_MESSAGE = 'Use lower-case letters, digits and hyphens, such as practice-areas.'

export type PageOptions = {
  /**
   * With Payload's drafts, a page has a published version and may have a newer draft. Without, a
   * save is the page and no versions are kept.
   */
  drafts: boolean
  slug: {
    /**
     * The pages a page's slug is unique among, worked out from the page being saved; null when it
     * doesn't say yet, which another field's check refuses.
     */
    among: (page: Record<string, unknown>) => Where | null
    /** The refusal when another of them has the slug. */
    taken: string
  }
}

type SlugOptions = Parameters<TextFieldSingleValidation>[1]

/**
 * Whether another of these pages has the slug. With drafts, a page holds the slug readers have and
 * the one its newest draft would publish; one that only an older draft had is free.
 */
async function isTaken(
  slug: string,
  among: Where,
  drafts: boolean,
  { collectionSlug, id, req }: SlugOptions,
): Promise<boolean> {
  const holds = async (draft: boolean, extra: Where[]) => {
    const { docs } = await req.payload.find({
      collection: collectionSlug as CollectionSlug,
      where: {
        and: [
          among,
          { slug: { equals: slug } },
          ...(id === undefined ? [] : [{ id: { not_equals: id } }]),
          ...extra,
        ],
      },
      draft,
      depth: 0,
      limit: 1,
      pagination: false,
      overrideAccess: true,
      req,
    })
    return docs.length > 0
  }
  if (!drafts) return holds(false, [])
  return (await holds(false, [{ _status: { equals: 'published' } }])) || holds(true, [])
}

const slugRule =
  ({ drafts, slug }: PageOptions): TextFieldSingleValidation =>
  async (value, options) => {
    const { data, event, operation } = options
    if (!hasText(value)) {
      const { title } = data as { title?: unknown }
      // A new page's form may leave it empty: saving makes it. With no title, the title is refused.
      const madeOnSave = operation === 'create' && (event === 'onChange' || !hasText(title))
      return madeOnSave || SLUG_MESSAGE
    }
    if (!/^[a-z0-9-]+$/.test(value)) return SLUG_MESSAGE
    const valid = await text(value, options)
    if (valid !== true || event === 'onChange') return valid
    const among = slug.among(data as Record<string, unknown>)
    return among && (await isTaken(value, among, drafts, options)) ? slug.taken : true
  }

const summary: TextareaFieldValidation = (value) =>
  (value?.length ?? 0) <= MOST_SUMMARY ? true : `Keep the summary to ${MOST_SUMMARY} characters.`

/**
 * The fields and the settings of a collection of pages. A collection with hooks or endpoints of its
 * own adds them to the settings', which keep the versions of a page with drafts.
 */
export function pageDefinition(options: PageOptions): {
  fields: Field[]
  settings: { admin: { useAsTitle: string } } & Pick<
    CollectionConfig,
    'versions' | 'hooks' | 'endpoints'
  >
} {
  return {
    fields: [
      { name: 'title', type: 'text', required: true },
      {
        name: 'slug',
        type: 'text',
        // Never empty, but not `required`: the admin checks required fields before this hook fills
        // the slug in, and would refuse a new page whose slug was left blank.
        validate: slugRule(options),
        hooks: {
          beforeValidate: [
            ({ value, data, operation }) =>
              operation === 'create' && !hasText(value) && hasText(data?.title)
                ? slugify(data.title)
                : value,
          ],
        },
        admin: {
          description:
            'The last part of the page’s address: lower-case letters, digits and hyphens. Left empty on a new page, it is made from the title.',
        },
      },
      {
        name: 'summary',
        type: 'textarea',
        validate: summary,
        admin: {
          description: `Shown where the page is listed. At most ${MOST_SUMMARY} characters.`,
        },
      },
      { name: 'body', type: 'richText', editor: pageBodyEditor, validate: linksToPagesOrHttps },
    ],
    settings: {
      admin: { useAsTitle: 'title' },
      ...(options.drafts ? pageVersions() : { versions: false }),
    },
  }
}

/** Where a page sits among its neighbours, for a collection that puts its pages in order. */
export const pageOrderField = (description: string): NumberField => ({
  name: 'order',
  type: 'number',
  required: true,
  defaultValue: 0,
  validate: (value: unknown, options: Parameters<typeof number>[1]) =>
    value == null || isWhole(value) ? number(value as number, options) : WHOLE_NUMBER_MESSAGE,
  admin: { description },
})
