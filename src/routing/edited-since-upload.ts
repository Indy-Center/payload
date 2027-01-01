import {
  APIError,
  type CheckboxField,
  type CollectionBeforeDeleteHook,
  type DataFromCollectionSlug,
  type PayloadRequest,
  type Where,
} from 'payload'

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

/** How many records match, each counted once however many of its fields point at the record. */
const countUsing = async (
  req: PayloadRequest,
  collection: 'adars' | 'adrs',
  where: Where,
): Promise<number> => {
  const found = await req.payload.find({
    collection,
    where,
    depth: 0,
    pagination: false,
    select: {},
    req,
    overrideAccess: true,
  })
  return new Set(found.docs.map(({ id }) => id)).size
}

/** Nobody edits an ADR, so the message doesn't tell an editor to take the record off one. */
function usedMessage(code: string, routes: number, adrs: number) {
  const counted = (count: number, one: string) =>
    count > 0 ? [`${count} ${count === 1 ? one : `${one}s`}`] : []
  const users = [...counted(routes, 'route'), ...counted(adrs, 'ADR')].join(' and ')
  const next = adrs > 0 ? 'Only an upload of ADR.xml changes an ADR.' : 'Remove it from them first.'
  return `${code} is used by ${users}. ${next}`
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
    const adrs = whereAdr ? await countUsing(req, 'adrs', whereAdr(id)) : 0
    if (routes + adrs > 0)
      throw new APIError(
        usedMessage(codeOf(doc as DataFromCollectionSlug<Slug>), routes, adrs),
        400,
        undefined,
        true,
      )
  }
