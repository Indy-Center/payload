import { isDeepStrictEqual } from 'node:util'
import {
  validations,
  type CollectionBeforeChangeHook,
  type FilterOptions,
  type NumberFieldSingleValidation,
  type PayloadRequest,
  type RelationshipFieldSingleValidation,
  type SelectFieldSingleValidation,
  type TextFieldSingleValidation,
} from 'payload'
import { aircraftOf } from '@/atctrainer/aircraft'
import type { AtctrainerScenario, Scenario } from '@/payload-types'
import { isUnchangedSince } from '@/stale-save'
import { takenFromAircraft } from './event-aircraft'
import { heldDetails } from './flight-plan-details'
import { idOf } from './ids'
import { pickedPosition } from './position-picker'

/**
 * The ATCTrainer scenario a course's scenario picks, the name, airport and student position it
 * takes from it, and what its events take from the aircraft they are tied to (decision 0081). All
 * of it stays stored on the scenario, so whatever reads it goes on working.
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

type Events = Scenario['events']

/**
 * The events with each one tied to an aircraft of the pick given its callsign, type and difficulty
 * (a removed aircraft's are its last). One tied to an aircraft the pick lacks keeps what the event
 * holds in `stored`, or what it came with when it isn't there. The rest, made by hand, are as given.
 */
function withAircraft(events: Events, pick: AtctrainerScenario | null, stored: Events): Events {
  const aircraft = new Map(pick ? aircraftOf(pick).map((one) => [one.vnasId, one]) : [])
  return events?.map((event) => {
    if (!event.aircraft) return event
    const tiedTo = aircraft.get(event.aircraft)
    if (tiedTo) return { ...event, ...takenFromAircraft(tiedTo) }
    const held = stored?.find(({ id }) => id && id === event.id)
    if (!held) return event
    const { callsign, aircraftType, difficulty } = held
    return { ...event, callsign, aircraftType, difficulty }
  })
}

/**
 * Sets the three, and what its tied events take from their aircraft, from the pick on every save,
 * whatever was sent. With no pick they keep what they hold. Runs before the fields' own checks,
 * which then see what will be stored.
 */
export const takeFromPick: CollectionBeforeChangeHook<Scenario> = async ({
  data: sent,
  operation,
  originalDoc,
  req,
}) => {
  const pick = await findPick(req, sent.atctrainerScenario)
  const data = { ...sent, events: withAircraft(sent.events, pick, originalDoc?.events) }
  if (pick) {
    const taken = takenFrom(pick)
    // Its student position gone, the scenario keeps its last; `requiredPick` refuses a new such pick.
    return {
      ...data,
      ...taken,
      studentPosition: taken.studentPosition ?? idOf(originalDoc?.studentPosition),
    }
  }
  if (operation === 'create') return data
  return {
    ...data,
    name: originalDoc?.name,
    airport: originalDoc?.airport,
    studentPosition: idOf(originalDoc?.studentPosition),
  }
}

/**
 * What has to be written to a stored scenario for it to match its pick, or null when it does. A
 * pick whose student position Positions lacks leaves the scenario the one it has.
 */
function outOfStep(scenario: Scenario, pick: AtctrainerScenario) {
  const { name, airport, studentPosition } = takenFrom(pick)
  const held = {
    name: scenario.name,
    airport: scenario.airport ?? '',
    studentPosition: idOf(scenario.studentPosition),
    events: scenario.events ?? [],
  }
  const wanted = {
    name,
    airport,
    studentPosition: studentPosition ?? held.studentPosition,
    events: withAircraft(held.events, pick, held.events),
  }
  return isDeepStrictEqual(held, wanted) ? null : wanted
}

/**
 * Brings every scenario with a pick in step with it, tied events included, after the ATCTrainer
 * scenarios were synced; one already in step isn't written. A removed pick, or aircraft, still
 * supplies its last values. Must run in the sync's transaction, so that both change or neither does.
 *
 * Written straight to the database: a scenario that a save would now refuse, for its pick's missing
 * student position or anything else on it, must not stop the sync.
 */
export async function bringInStep(req: PayloadRequest): Promise<void> {
  const below = { collection: 'scenarios', depth: 0, overrideAccess: true, req } as const
  const { docs } = await req.payload.find({
    ...below,
    where: { atctrainerScenario: { exists: true } },
    pagination: false,
  })
  for (const found of docs) {
    const { id } = found
    let scenario: Scenario = found
    for (;;) {
      const pick = await findPick(req, scenario.atctrainerScenario)
      const changes = pick && outOfStep(scenario, pick)
      if (!changes) break
      // Its events are written whole, so one saved since it was read is read again first.
      if (await isUnchangedSince(req, { collection: 'scenarios', id }, scenario.updatedAt)) {
        // The whole record: the adapter writes a row with an array as an upsert.
        const data = { ...scenario, ...changes, updatedAt: new Date().toISOString() }
        await req.payload.db.updateOne({ collection: 'scenarios', id, data, req })
        break
      }
      scenario = await req.payload.findByID({ ...below, id })
    }
  }
}

/** The pick the stored scenario already has, by id; null for a new scenario. */
async function storedPick(
  req: PayloadRequest,
  id: number | string | undefined,
): Promise<string | null> {
  if (!id) return null
  const stored = await req.payload.findByID({
    collection: 'scenarios',
    id: String(id),
    depth: 0,
    select: { atctrainerScenario: true },
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  return idOf(stored?.atctrainerScenario)
}

/** ATCTrainer scenarios vNAS still lists, and the one the stored scenario already picks. */
export const pickableScenarios: FilterOptions = async ({ id, req }) => {
  const listed = { removed: { not_equals: true } }
  const picked = await storedPick(req, id)
  return picked ? { or: [listed, { id: { equals: picked } }] } : listed
}

/**
 * A pick, unless the scenario is retired. A new or changed one needs a student position; one the
 * scenario already has may have lost it since, and `takeFromPick` keeps the scenario's last.
 */
export const requiredPick: RelationshipFieldSingleValidation = async (value, options) => {
  if (!value) return (options.data as Partial<Scenario>).retired === true || NO_PICK
  const valid = await validations.relationship(value, options)
  if (valid !== true) return valid
  const pick = await findPick(options.req, value as string)
  if (!pick || pick.studentPosition) return true
  return (await storedPick(options.req, options.id)) === pick.id || PICK_WITHOUT_POSITION
}

export const DETAILS_NOT_TIED = 'Tie the event to an aircraft to give it flight plan details.'
export const DETAILS_HAS_PLAN = "ATCTrainer already has this aircraft's flight plan."
export const DETAILS_WITHOUT_RULES = 'Choose VFR or IFR for these details.'
export const NOT_AN_ALTITUDE = 'Give the altitude in feet, such as 3500.'

/** Whether the stored scenario's own event holds these details already, on the same aircraft. */
async function alreadyHeld(
  req: PayloadRequest,
  scenario: number | string | undefined,
  event: NonNullable<Events>[number],
): Promise<boolean> {
  if (!scenario || !event.id) return false
  const stored = await req.payload.findByID({
    collection: 'scenarios',
    id: String(scenario),
    depth: 0,
    select: { events: true },
    disableErrors: true,
    overrideAccess: true,
    req,
  })
  const held = stored?.events?.find(({ id }) => id === event.id)
  return (
    held?.aircraft === event.aircraft &&
    isDeepStrictEqual(heldDetails(held?.flightPlan), heldDetails(event.flightPlan))
  )
}

/**
 * On an event's `flightPlan.rules`, for the whole group: details go only on an event tied to an
 * aircraft vNAS gives no flight plan, and need their rules. Those held from before vNAS had one may
 * stay or be cleared, not changed; on an aircraft the pick lacks, nothing says vNAS has one.
 */
export const detailsAllowed: SelectFieldSingleValidation = async (value, options) => {
  const valid = await validations.select(value, options)
  // Payload doesn't say which event it is while the form is being filled in; the save does.
  if (valid !== true || options.event === 'onChange') return valid
  const { atctrainerScenario, events } = options.data as Partial<Scenario>
  const event = events?.[Number(options.path[1])]
  if (!event || !heldDetails(event.flightPlan)) return true
  if (!event.aircraft) return DETAILS_NOT_TIED
  const pick = await findPick(options.req, atctrainerScenario)
  const tiedTo = pick && aircraftOf(pick).find(({ vnasId }) => vnasId === event.aircraft)
  if (tiedTo?.flightPlan && !(await alreadyHeld(options.req, options.id, event)))
    return DETAILS_HAS_PLAN
  return value ? true : DETAILS_WITHOUT_RULES
}

export const altitudeInFeet: NumberFieldSingleValidation = (value) =>
  value == null || (Number.isInteger(value) && value >= 0 && value <= 60000) || NOT_AN_ALTITUDE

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
