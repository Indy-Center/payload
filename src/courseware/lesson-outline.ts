import { randomBytes } from 'crypto'
import {
  ValidationError,
  type ArrayField,
  type Field,
  type FieldHook,
  type RequestContext,
} from 'payload'
import type { LessonPlan } from '@/payload-types'
import { rowLabelComponent } from './row-label-component'

/**
 * A lesson plan's outline: a tree of outline items, three levels deep (decisions 0077 and 0078).
 * The field is `lessonOutline`, since "outline" here already means an edition's modules and their
 * lesson plans (`outline.ts`).
 */

/** How many levels of items an outline holds. */
const LEVELS = 3

/**
 * An outline item as it is stored, at any level; one at the deepest level has no `items`.
 * `resources` are the ids of rows in the same lesson plan's `resources`, in the order picked.
 */
export type OutlineItemRow = {
  id?: string | null
  title: string
  body?: string | null
  teacherNote?: string | null
  resources?: string[] | null
  items?: OutlineItemRow[] | null
}

/**
 * An array of outline items holding `levels` levels of them. Payload on Postgres can't nest a
 * field inside itself, so each level is built, and only those above the last get `items`.
 */
export function outlineItemsField(
  { name, label }: { name: string; label: string },
  levels: number = LEVELS,
): ArrayField {
  const items: Field[] =
    levels > 1 ? [outlineItemsField({ name: 'items', label: 'Items' }, levels - 1)] : []
  return {
    name,
    label,
    type: 'array',
    labels: { singular: 'Outline item', plural: 'Outline items' },
    admin: { components: { RowLabel: rowLabelComponent('outline-item') } },
    fields: [
      { name: 'title', type: 'text', required: true },
      { name: 'body', type: 'textarea' },
      {
        name: 'teacherNote',
        label: 'Teacher note',
        type: 'textarea',
        admin: { description: 'Shown only to teachers.' },
      },
      {
        // A JSON list, so an item's picks are on its own row and go wherever the row does.
        name: 'resources',
        label: 'Resources',
        type: 'json',
        typescriptSchema: [() => ({ type: ['array', 'null'], items: { type: 'string' } })],
        admin: {
          description: "From this lesson plan's resources. 🔒 is teacher-only.",
          components: {
            Field: '/components/admin/OutlineResourcePicker#OutlineResourcePicker',
          },
        },
      },
      ...items,
    ],
  }
}

const TOO_DEEP = "An outline goes three levels deep, so this item can't hold items of its own."

/**
 * Refuses a save that sends items below the third level. Payload's Postgres write walks only the
 * configured fields, so it would drop them without a word. Runs on the data as sent.
 */
export function refuseItemsTooDeep(outline: unknown): void {
  const errors: { path: string; message: string }[] = []
  const look = (rows: unknown, path: string, level: number) => {
    if (!Array.isArray(rows)) return
    if (level > LEVELS) {
      if (rows.length > 0) errors.push({ path, message: TOO_DEEP })
      return
    }
    rows.forEach((row, index) => look(row?.items, `${path}.${index}.items`, level + 1))
  }
  look(outline, 'lessonOutline', 1)
  if (errors.length > 0) throw new ValidationError({ errors })
}

type ResourceRows = readonly { id?: string | null }[] | null | undefined

/** The outline with `change` made to each item's picks, at every level. */
function mapPicks(outline: unknown, change: (picks: string[]) => string[]): unknown {
  return Array.isArray(outline)
    ? outline.map((row) => ({
        ...row,
        resources: Array.isArray(row?.resources) ? change(row.resources) : [],
        ...(row?.items !== undefined ? { items: mapPicks(row.items, change) } : {}),
      }))
    : outline
}

/** The outline with every pick that names none of these resource rows left out, at every level. */
export function dropUnknownPicks(outline: unknown, resources: ResourceRows): unknown {
  const known = new Set((resources ?? []).map((row) => row.id))
  return mapPicks(outline, (picks) => picks.filter((id) => known.has(id)))
}

/** Where a duplicate notes its source's resource row ids, for the copy's save to read. */
const SOURCE_RESOURCE_IDS = 'duplicatedLessonPlanResourceIds'

/**
 * The `resources` field's `beforeDuplicate` hook: notes the source's row ids, in order, before
 * Payload gives the copy's rows new ones.
 */
export const noteSourceResourceIds: FieldHook = ({ req, value }) => {
  req.context[SOURCE_RESOURCE_IDS] = Array.isArray(value) ? value.map((row) => row.id) : []
  return value
}

/**
 * The row ids a duplicate noted, if any. Taken off the context, so that a later save in the same
 * request doesn't read them as its own. A duplicate refused before its copy's save reaches this
 * leaves them for the next save, so only a create may use them.
 */
export function takeSourceResourceIds(context: RequestContext): string[] | null {
  const ids = context[SOURCE_RESOURCE_IDS] as string[] | undefined
  delete context[SOURCE_RESOURCE_IDS]
  return ids ?? null
}

/**
 * A duplicate's outline with each pick of a source row naming the copy's row in the same place
 * instead. Left as it is when the copy hasn't as many rows as the source, since which is which
 * can't be told.
 */
export function remapPicks(
  outline: unknown,
  sourceIds: string[],
  resources: ResourceRows,
): unknown {
  if (sourceIds.length !== (resources ?? []).length) return outline
  const copied = new Map(sourceIds.map((id, place) => [id, resources?.[place].id]))
  return mapPicks(outline, (picks) => picks.map((id) => copied.get(id) ?? id))
}

/** A row id as Payload makes them: an ObjectId, its time and then random bytes, in hex. */
const newRowId = () =>
  Math.floor(Date.now() / 1000)
    .toString(16)
    .padStart(8, '0') + randomBytes(8).toString('hex')

/**
 * A copy of a lesson plan's resources and outline for another lesson plan. A row's id is its
 * table's key, so none is reused: each copied resource is given its new id here, and the copied
 * items' picks name those; nothing refers to an item, so Payload gives those theirs.
 */
export function copyResourcesAndOutline(plan: Pick<LessonPlan, 'resources' | 'lessonOutline'>) {
  const copied = new Map((plan.resources ?? []).map((row) => [row.id, newRowId()]))
  const copyItems = (rows: OutlineItemRow[] | null | undefined): OutlineItemRow[] =>
    (rows ?? []).map(({ title, body, teacherNote, resources, items }) => ({
      title,
      body,
      teacherNote,
      resources: (resources ?? []).flatMap((id) => copied.get(id) ?? []),
      ...(items ? { items: copyItems(items) } : {}),
    }))
  return {
    resources: (plan.resources ?? []).map((row) => ({
      id: copied.get(row.id),
      title: row.title,
      url: row.url,
      teacherOnly: row.teacherOnly,
      note: row.note,
    })),
    lessonOutline: copyItems(plan.lessonOutline),
  }
}
