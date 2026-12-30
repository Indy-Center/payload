import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'
import { link, paragraph, state, text } from '../courseware/lexical'
import { uploadNode } from './helpers'

/**
 * Nodes the editor never makes, but that a save through the API could store, each with what the
 * library is served in its place.
 */

const WORDS = 'Made-up words'
const ADDRESS = 'https://example.com/'

const linkWith = (fields: unknown, type = 'link') => ({
  ...link('made-up-link', fields as Record<string, unknown>, WORDS),
  type,
})
const toAddress = linkWith({ linkType: 'custom', newTab: false, url: ADDRESS })
const itsWords = [text(WORDS)]

const custom = (more: Record<string, unknown>) =>
  linkWith({ linkType: 'custom', newTab: false, url: ADDRESS, ...more })
const internal = (doc: unknown) => linkWith({ linkType: 'internal', newTab: false, doc })
const upload = (value: unknown) => uploadNode(value as string)

/** By name: the node, given the id of a page readers don't have, and what is served for it. */
export const BAD_NODES: Record<string, { node: (page: string) => unknown; served: unknown[] }> = {
  'a link to an address that has a page too': {
    node: (value) => custom({ doc: { relationTo: 'airport-pages', value } }),
    served: [toAddress],
  },
  'a link to an address that has a page whose value is no id': {
    node: () => custom({ doc: { relationTo: 'airport-pages', value: 'nonsense' } }),
    served: [toAddress],
  },
  'an autolink to an address that has a page too': {
    node: (value) => ({
      ...custom({ doc: { relationTo: 'airport-pages', value } }),
      type: 'autolink',
    }),
    served: [{ ...toAddress, type: 'autolink' }],
  },
  'a link to an address that doesn’t say which kind it is': {
    node: (value) => linkWith({ newTab: false, url: ADDRESS, doc: { relationTo: 'users', value } }),
    served: [toAddress],
  },
  'a link whose address is a number': { node: () => custom({ url: 5 }), served: itsWords },
  'a link with no address': { node: () => custom({ url: null }), served: itsWords },
  'a link to an address that isn’t https': {
    node: () => custom({ url: 'http://example.com' }),
    served: itsWords,
  },
  'a link with no fields': { node: () => linkWith(undefined), served: itsWords },
  'a link with null for fields': { node: () => linkWith(null), served: itsWords },
  'a page link whose value is no id': {
    node: () => internal({ relationTo: 'airport-pages', value: 'nonsense' }),
    served: itsWords,
  },
  'a page link whose value is a number': {
    node: () => internal({ relationTo: 'book-pages', value: 5 }),
    served: itsWords,
  },
  'a page link whose record has a number for its id': {
    node: () => internal({ relationTo: 'airport-pages', value: { id: 5 } }),
    served: itsWords,
  },
  'a page link to no page collection': {
    node: (value) => internal({ relationTo: 'users', value }),
    served: itsWords,
  },
  'a page link whose collection is a number': {
    node: (value) => internal({ relationTo: 5, value }),
    served: itsWords,
  },
  'a page link with null for its page': { node: () => internal(null), served: itsWords },
  'a page link with words for its page': { node: () => internal('nonsense'), served: itsWords },
  'a page link with a list for its page': { node: () => internal([null]), served: itsWords },
  'an upload whose value is no id': { node: () => upload('nonsense'), served: [] },
  'an upload whose value is a number': { node: () => upload(5), served: [] },
  'an upload whose value is null': { node: () => upload(null), served: [] },
  'an upload whose value is a list': { node: () => upload(['nonsense']), served: [] },
  'an upload whose record has a number for its id': { node: () => upload({ id: 5 }), served: [] },
  'text that is a number': { node: () => text(5 as never), served: [] },
  'a node whose type is a number': { node: () => ({ ...text(WORDS), type: 5 }), served: [] },
  'a list for a node': { node: () => ['nonsense'], served: [] },
  'a node whose children are no list': {
    node: () => ({ ...linkWith({ linkType: 'internal' }), children: 'nonsense' }),
    served: [],
  },
}

export const badNodes = Object.entries(BAD_NODES)

/** A text with these in the middle of a paragraph, and another paragraph after. */
export const around = (...nodes: unknown[]) =>
  state([paragraph([text('Before. '), ...nodes, text(' After.')]), paragraph([text('The rest.')])])

/** Puts a text in the database as it is, past every check of a save. */
export async function storeText(
  payload: Payload,
  [table, column, key]: [table: string, column: string, key: string],
  id: string,
  value: unknown,
) {
  const { pool } = payload.db as unknown as PostgresAdapter
  const { rowCount } = await pool.query(
    `update "${table}" set "${column}" = $1::jsonb where "${key}" = $2`,
    [JSON.stringify(value), id],
  )
  if (rowCount !== 1) throw new Error(`Expected one row of ${table}, not ${rowCount}`)
}
