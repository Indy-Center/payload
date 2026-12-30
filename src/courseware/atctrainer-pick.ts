import {
  validations,
  type CollectionBeforeChangeHook,
  type FilterOptions,
  type PayloadRequest,
  type RelationshipFieldSingleValidation,
  type TextFieldSingleValidation,
} from 'payload'
import type { AtctrainerScenario, Scenario } from '@/payload-types'
import { idOf } from './ids'
import { pickedPosition } from './position-picker'

/**
 * The ATCTrainer scenario a course's scenario picks, and the name, airport and student position it
 * takes from it (decision 0081). The three stay stored on the scenario, so whatever reads them
 * goes on working.
 */

export const NO_PICK = 'Pick the ATCTrainer scenario.'
export const PICK_WITHOUT_POSITION =
  "That ATCTrainer scenario's student position isn't in Positions. Sync positions, then scenarios."

/** An ATCTrainer scenario by id, read below access; null when there is none. */
export async function findPick(
  req: PayloadRequest,
  pick: string | AtctrainerScenario | null | undefined,
): Promise<AtctrainerScenario | null> {
  const id = idOf(pick)
  if (!id) return null
  const { docs } = await req.payload.find({
    collection: 'atctrainer-scenarios',
    where: { id: { equals: id } },
    depth: 0,
    limit: 1,
    pagination: false,
    overrideAccess: true,
    req,
  })
  return docs[0] ?? null
}

/** What a scenario takes from its pick. `studentPosition` is null when Positions lacks it. */
export const takenFrom = (pick: AtctrainerScenario) => ({
  name: pick.name,
  airport: pick.airportCode ?? '',
  studentPosition: idOf(pick.studentPosition),
})

/**
 * Sets the three from the pick on every save, whatever was sent. With no pick they keep what they
 * hold. Runs before the fields' own checks, which then see what will be stored.
 */
export const takeFromPick: CollectionBeforeChangeHook<Scenario> = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  const pick = await findPick(req, data.atctrainerScenario)
  if (pick) return { ...data, ...takenFrom(pick) }
  if (operation === 'create') return data
  return {
    ...data,
    name: originalDoc?.name,
    airport: originalDoc?.airport,
    studentPosition: idOf(originalDoc?.studentPosition),
  }
}

/** ATCTrainer scenarios vNAS still lists, and the one the stored scenario already picks. */
export const pickableScenarios: FilterOptions = async ({ id, req }) => {
  const listed = { removed: { not_equals: true } }
  if (!id) return listed
  const stored = await req.payload.findByID({
    collection: 'scenarios',
    id: String(id),
    depth: 0,
    select: { atctrainerScenario: true },
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  const picked = idOf(stored?.atctrainerScenario)
  return picked ? { or: [listed, { id: { equals: picked } }] } : listed
}

/** A pick with a student position, unless the scenario is retired: then it may have no pick. */
export const requiredPick: RelationshipFieldSingleValidation = async (value, options) => {
  if (!value) return (options.data as Partial<Scenario>).retired === true || NO_PICK
  const valid = await validations.relationship(value, options)
  if (valid !== true) return valid
  const pick = await findPick(options.req, value as string)
  return !pick || pick.studentPosition ? true : PICK_WITHOUT_POSITION
}

/**
 * Whether the scenario keeps its own name and student position, so they are checked. Otherwise the
 * pick supplies them, or the missing pick is what the save is refused for.
 */
const keepsItsOwn = (data: Partial<Scenario>) => !data.atctrainerScenario && data.retired === true

export const nameFromPick: TextFieldSingleValidation = (value, options) =>
  keepsItsOwn(options.data as Partial<Scenario>) ? validations.text(value, options) : true

export const studentPositionFromPick: RelationshipFieldSingleValidation = (value, options) =>
  keepsItsOwn(options.data as Partial<Scenario>)
    ? pickedPosition('studentPosition')(value, options)
    : true
