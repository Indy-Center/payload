import {
  APIError,
  type CheckboxField,
  type CollectionBeforeDeleteHook,
  type DataFromCollectionSlug,
  type PayloadRequest,
  type Where,
} from 'payload'
import type { User } from '@/payload-types'
import { centersKept } from '@/routing/access'

/**
 * Routes, airports and aircraft classes remember when someone edited a record an upload filled in
 * (routing decision 0004), so the next upload can tell. A save made by an upload carries this
 * request context flag and is not an edit.
 */
export const ADAPTATION_UPLOAD = 'adaptationUpload'

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}T/

/** A value as it would be compared: empty things are null, dates are instants, row ids are ignored. */
const comparable = (value: unknown): unknown => {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string' && DATE_TEXT.test(value)) {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? value : new Date(time).toISOString()
  }
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    return value.length === 0 ? null : value.map(comparable)
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== 'id')
      .map(([key, entry]) => [key, comparable(entry)] as const)
      .filter(([, entry]) => entry !== null)
      .sort(([a], [b]) => a.localeCompare(b))
    return entries.length === 0 ? null : Object.fromEntries(entries)
  }
  return value
}

export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(comparable(a)) === JSON.stringify(comparable(b))

/** The mark itself, on each record an upload fills in. */
export const editedSinceUploadField: CheckboxField = {
  name: 'editedSinceUpload',
  label: 'Edited since upload',
  type: 'checkbox',
  defaultValue: false,
  admin: { readOnly: true },
}

type Args = {
  data: Record<string, unknown>
  originalDoc?: Record<string, unknown>
  operation: string
  context: Record<string, unknown> | undefined
  /** The fields whose change counts; a function says which of the saved fields count. */
  counts: readonly string[] | ((field: string) => boolean)
}

/** Marks `data` as edited when an update, not made by an upload, changes a field that counts. */
export const markEdited = ({ data, originalDoc, operation, context, counts }: Args) => {
  if (operation !== 'update' || context?.[ADAPTATION_UPLOAD]) return data
  const counted = typeof counts === 'function' ? counts : (field: string) => counts.includes(field)
  const changed = Object.keys(data).some(
    (field) => counted(field) && !sameValue(data[field], originalDoc?.[field]),
  )
  return changed ? { ...data, editedSinceUpload: true } : data
}

/** How many records use one: those the person may read, and whether any they may not do. */
type Using = { own: number; others: boolean }

/** Each record is counted once, however many of its fields point at the one used. */
const countUsing = async (
  req: PayloadRequest,
  collection: 'adars' | 'adrs',
  where: Where,
): Promise<Using> => {
  const found = await req.payload.find({
    collection,
    where,
    depth: 0,
    pagination: false,
    select: { artcc: true },
    req,
    overrideAccess: true,
  })
  const centers = req.user ? centersKept(req.user as User) : 'all'
  const all = new Map(found.docs.map(({ id, artcc }) => [id, artcc]))
  const own = [...all.values()].filter((artcc) => centers === 'all' || centers.includes(artcc))
  return { own: own.length, others: own.length < all.size }
}

/**
 * Another center's records are said to be there, not how many. Nobody edits an ADR, so the message
 * doesn't tell an editor to take the record off one.
 */
function usedMessage(code: string, routes: Using, adrs: Using) {
  const counted = ({ own }: Using, one: string) =>
    own > 0 ? [`${own} ${own === 1 ? one : `${one}s`}`] : []
  const others = routes.others || adrs.others
  const users = [
    ...counted(routes, 'route'),
    ...counted(adrs, 'ADR'),
    ...(others ? ["other centers' records"] : []),
  ]
  const listed =
    users.length > 2 ? `${users.slice(0, -1).join(', ')} and ${users.at(-1)}` : users.join(' and ')
  const next = [
    ...(others ? ['Only those centers can remove it from theirs.'] : []),
    ...(adrs.own > 0 ? ['Only an upload of ADR.xml changes an ADR.'] : []),
  ]
  return `${code} is used by ${listed}. ${next.join(' ') || 'Remove it from them first.'}`
}

/** Refuses to delete an airport or class that routes use, naming it by `codeOf`. */
export const refuseDeleteWhileUsed =
  <Slug extends 'airports' | 'aircraft-classes'>(
    collection: Slug,
    codeOf: (doc: DataFromCollectionSlug<Slug>) => string,
    where: (id: number | string) => Where,
    /** The ADRs that use it, where they count too. */
    whereAdr?: (id: number | string) => Where,
  ): CollectionBeforeDeleteHook =>
  async ({ id, req }) => {
    const doc = await req.payload.findByID({
      collection,
      id,
      depth: 0,
      req,
      overrideAccess: true,
    })
    const routes = await countUsing(req, 'adars', where(id))
    const adrs = whereAdr ? await countUsing(req, 'adrs', whereAdr(id)) : { own: 0, others: false }
    if (routes.own + adrs.own > 0 || routes.others || adrs.others)
      throw new APIError(
        usedMessage(codeOf(doc as DataFromCollectionSlug<Slug>), routes, adrs),
        400,
        undefined,
        true,
      )
  }
