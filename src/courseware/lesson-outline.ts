import { randomBytes } from 'crypto'
import { ValidationError, type ArrayField, type Field } from 'payload'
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

/** The outline with every pick that names none of these resource rows left out, at every level. */
export function dropUnknownPicks(outline: unknown, resources: ResourceRows): unknown {
  const known = new Set((resources ?? []).map((row) => row.id))
  const drop = (rows: unknown): unknown =>
    Array.isArray(rows)
      ? rows.map((row) => ({
          ...row,
          resources: Array.isArray(row?.resources)
            ? row.resources.filter((id: string) => known.has(id))
            : [],
          ...(row?.items !== undefined ? { items: drop(row.items) } : {}),
        }))
      : rows
  return drop(outline)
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
