import type {
  ArrayField,
  Field,
  FilterOptions,
  PayloadRequest,
  RadioFieldValidation,
  RelationshipFieldSingleValidation,
  TextFieldSingleValidation,
  Where,
} from 'payload'
import { radio, relationship, text } from 'payload/shared'
import { hasText } from '@/has-text'
import { isHttpsLink } from '@/courseware/https-link'
import { idOf } from '@/courseware/ids'
import type { Airport } from '@/payload-types'
import { pilotFieldAccess } from './access'

/** The scenery an airport has for flight simulators (payload decision 0007). */

export const LINK_MESSAGE = 'Links start with https://.'
const NOT_BOTH = 'Give a developer or a partner, not both.'

type SceneryRow = NonNullable<Airport['scenery']>[number]
type SentRow = Partial<SceneryRow>

const sameRow = (rows: unknown, id: unknown): SentRow =>
  (Array.isArray(rows) && id && (rows as SentRow[]).find((row) => row.id === id)) || {}

/**
 * Keeps on each row only what its "by" names. A developer and a partner sent together are left as
 * they are, for `by`'s check to refuse, unless the one not chosen is what the row already held:
 * that is a row being changed from one to the other.
 */
export function keepOneName(rows: unknown, stored: unknown): unknown {
  if (!Array.isArray(rows)) return rows
  return (rows as (SentRow | null)[]).map((row) => {
    if (!row) return row
    const before = sameRow(stored, row.id)
    const by = row.by ?? before.by ?? 'none'
    const notDeveloper = by !== 'developer'
    const notPartner = by !== 'partner'
    if (hasText(row.developer) && idOf(row.partner)) {
      const leftOver =
        (notDeveloper && row.developer === before.developer) ||
        (notPartner && idOf(row.partner) === idOf(before.partner))
      if (!leftOver) return row
    }
    // Null, not left out: Payload fills a field left out from the stored row.
    return {
      ...row,
      ...(notDeveloper && { developer: null }),
      ...(notPartner && { partner: null }),
    }
  })
}

/** Checked on `by`, which always shows: Payload skips the check of a hidden field. */
const by: RadioFieldValidation = (value, options) => {
  const { developer, partner } = options.siblingData as SentRow
  return hasText(developer) && idOf(partner) ? NOT_BOTH : radio(value, options)
}

const url: TextFieldSingleValidation = (value, options) =>
  hasText(value) && !isHttpsLink(value) ? LINK_MESSAGE : text(value, options)

/** The whole airport is read: with `select: { scenery: true }` Payload leaves `simulators` empty. */
const storedScenery = async (req: PayloadRequest, id: number | string) =>
  (
    await req.payload.findByID({
      collection: 'airports',
      id,
      depth: 0,
      disableErrors: true,
      overrideAccess: true,
      req,
    })
  )?.scenery

/**
 * Deleting a partner empties the rows that name it, and leaves them by a partner. Such a row is
 * accepted as it is, since refusing it would stop every save of its airport, by people who may not
 * change scenery among them. No other row may be by a partner and have none.
 */
const partner: RelationshipFieldSingleValidation = async (value, options) => {
  const { id, req, siblingData } = options
  const rowId = (siblingData as SentRow).id
  if (!value && id && rowId) {
    const before = sameRow(await storedScenery(req, id), rowId)
    if (before.by === 'partner' && !idOf(before.partner)) return true
  }
  return relationship(value, options)
}

/** Simulators in use, and the retired ones this row already picks. */
const pickableSimulator: FilterOptions = async ({ id, req, siblingData }) => {
  const live: Where = { retired: { not_equals: true } }
  const rowId = (siblingData as SentRow | undefined)?.id
  if (!id || !rowId) return live
  const picked = (sameRow(await storedScenery(req, id), rowId).simulators ?? [])
    .map(idOf)
    .filter((simulator) => simulator !== null)
  return picked.length === 0 ? live : { or: [live, { id: { in: picked } }] }
}

const names = (who: 'developer' | 'partner') => (_: unknown, row: SentRow | undefined) =>
  row?.by === who

const fields: Field[] = [
  {
    name: 'simulators',
    type: 'relationship',
    relationTo: 'simulators',
    hasMany: true,
    required: true,
    filterOptions: pickableSimulator,
  },
  { name: 'title', type: 'text', required: true },
  { name: 'url', label: 'URL', type: 'text', required: true, validate: url },
  {
    name: 'type',
    type: 'select',
    required: true,
    options: [
      { label: 'Freeware', value: 'freeware' },
      { label: 'Payware', value: 'payware' },
    ],
  },
  {
    name: 'by',
    type: 'radio',
    required: true,
    defaultValue: 'none',
    options: [
      { label: 'Nobody named', value: 'none' },
      { label: 'Developer', value: 'developer' },
      { label: 'Partner', value: 'partner' },
    ],
    validate: by,
  },
  {
    name: 'developer',
    type: 'text',
    required: true,
    maxLength: 100,
    admin: { condition: names('developer') },
  },
  {
    name: 'partner',
    type: 'relationship',
    relationTo: 'partners',
    required: true,
    validate: partner,
    admin: { condition: names('partner') },
  },
  {
    name: 'naming',
    type: 'ui',
    admin: {
      components: { Field: '/components/admin/airports/SceneryNaming#SceneryNaming' },
      disableListColumn: true,
    },
  },
  { name: 'image', type: 'upload', relationTo: 'media' },
  { name: 'credit', type: 'text', maxLength: 100 },
]

export const sceneryField: ArrayField = {
  name: 'scenery',
  labels: { singular: 'Scenery', plural: 'Scenery' },
  type: 'array',
  maxRows: 20,
  access: pilotFieldAccess,
  hooks: {
    beforeValidate: [({ value, previousValue }) => keepOneName(value, previousValue)],
  },
  fields,
}
