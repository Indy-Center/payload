import type {
  CollectionConfig,
  CollectionSlug,
  Field,
  NumberField,
  TextareaField,
  TextareaFieldValidation,
  TextField,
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

/** The slug a save would store: on a new page, one left empty is made from the title. */
const slugToSave = (value: unknown, title: unknown, operation: unknown) =>
  operation === 'create' && !hasText(value) && hasText(title) ? slugify(title) : value

/**
 * Holds for a save and for the form's own check alike. The form checks again after a refused save,
 * and drops the message of any field that passes, so a check that let more through would lose it.
 */
const slugRule =
  ({ drafts, slug }: PageOptions): TextFieldSingleValidation =>
  async (value, options) => {
    const { data, operation } = options
    const { title } = data as { title?: unknown }
    // With no title to make a new page's slug from, the title is refused.
    if (operation === 'create' && !hasText(value) && !hasText(title)) return true
    const saved = slugToSave(value, title, operation)
    if (!hasText(saved) || !/^[a-z0-9-]+$/.test(saved)) return SLUG_MESSAGE
    const valid = await text(saved, options)
    if (valid !== true) return valid
    const among = slug.among(data as Record<string, unknown>)
    return among && (await isTaken(saved, among, drafts, options)) ? slug.taken : true
  }

/** A slug made from the title when left empty, also for a collection that isn't of pages. */
export const slugField = (options: PageOptions, description: string) =>
  ({
    name: 'slug',
    type: 'text',
    // Never empty, but not `required`: the admin checks required fields before this hook fills
    // the slug in, and would refuse a new page whose slug was left blank.
    validate: slugRule(options),
    hooks: {
      beforeValidate: [({ value, data, operation }) => slugToSave(value, data?.title, operation)],
    },
    admin: { description },
  }) satisfies TextField

const summary: TextareaFieldValidation = (value) =>
  (value?.length ?? 0) <= MOST_SUMMARY ? true : `Keep the summary to ${MOST_SUMMARY} characters.`

/** The summary, also for a collection that isn't of pages. */
export const summaryField = (description?: string): TextareaField => ({
  name: 'summary',
  type: 'textarea',
  validate: summary,
  admin: { description },
})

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
      slugField(
        options,
        'The last part of the page’s address: lower-case letters, digits and hyphens. Left empty on a new page, it is made from the title.',
      ),
      summaryField(`Shown where the page is listed. At most ${MOST_SUMMARY} characters.`),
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
