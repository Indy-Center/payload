/**
 * The center (ARTCC) a route or ADR belongs to, and those a person edits for (ict decision 0033): an
 * id of three characters, as the FAA's files write a site's.
 */
import { mayActAs } from '@/cms-admin'
import type { User } from '@/payload-types'

const ARTCC_PATTERN = /^[A-Z0-9]{3}$/

export const ARTCC_MESSAGE = 'Give the center by its three-character id, such as ZID.'
export const ARTCCS_MESSAGE = 'Give each center by its three-character id, such as ZID.'
export const CHOOSE_CENTER_MESSAGE = 'Choose which center the route is for.'
export const NO_CENTER_MESSAGE = "You aren't an editor for any center."
export const notYourCenterMessage = (artcc: string) => `You aren't an editor for ${artcc}.`
export const notYourFileMessage = (artcc: string) =>
  `That file is ${artcc}'s. ${notYourCenterMessage(artcc)}`

/** An id upper-cased and trimmed; anything that is not text is left for the checks. */
export const artccValue = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value

/** A person's centers, each once. */
export const artccsValue = (value: unknown): unknown =>
  Array.isArray(value) ? [...new Set(value.map(artccValue))] : value

const isArtcc = (value: unknown): value is string =>
  typeof value === 'string' && ARTCC_PATTERN.test(value)

export const artccProblem = (value: unknown): string | true =>
  isArtcc(value) ? true : ARTCC_MESSAGE

export const artccsProblem = (value: readonly unknown[] | null | undefined): string | true =>
  (value ?? []).every(isArtcc) ? true : ARTCCS_MESSAGE

type Maker = Pick<User, 'roles' | 'artccs'> | null | undefined

/** The center a new route has before anyone chooses: its maker's, when they hold just one. */
export const onlyCenter = (maker: Maker): string | undefined =>
  maker?.artccs?.length === 1 ? maker.artccs[0] : undefined

/** Whether its maker may make a route for this center: one of theirs, or any for the CMS admin. */
export function makersCenterProblem(value: unknown, maker: Maker): string | true {
  const isAdmin = mayActAs(maker)
  const own = maker?.artccs ?? []
  if (!isAdmin && own.length === 0) return NO_CENTER_MESSAGE
  if (!value) return CHOOSE_CENTER_MESSAGE
  if (!isArtcc(value)) return ARTCC_MESSAGE
  return isAdmin || own.includes(value) ? true : notYourCenterMessage(value)
}
