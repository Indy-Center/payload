/**
 * The ATCTrainer scenarios as ICT reads them (courseware decision 0081). The types are a contract
 * with ICT, written here and not taken from `payload-types`.
 */
import type { PayloadRequest } from 'payload'
import { aircraftOf, servedAircraft, type ServedAircraft } from '@/atctrainer/aircraft'
import type { AtctrainerScenario } from '@/payload-types'
import { NoSuchRecord } from './read'

/** What `GET /api/routing/v1/scenarios` serves. */
export type ScenariosDocument = {
  scenarios: (ScenarioSummary & {
    /** Aircraft not removed. */
    aircraftCount: number
  })[]
}

/** What `GET /api/routing/v1/scenarios/:id` serves. */
export type ScenarioDocument = ScenarioSummary & {
  /** vNAS's order, removed ones last. */
  aircraft: ServedAircraft[]
}

export type ScenarioSummary = {
  /** vNAS's scenario id. */
  id: string
  name: string
  /** vNAS's primary airport, an FAA code such as "HUF"; null when it names none. */
  airport: string | null
  /** The student position's vNAS id. */
  studentPosition: string
  minimumRating: string | null
  removed: boolean
}

type Summarized = Pick<
  AtctrainerScenario,
  'vnasId' | 'name' | 'airportCode' | 'studentPositionVnasId' | 'minimumRating' | 'removed'
>

const summaryOf = (scenario: Summarized): ScenarioSummary => ({
  id: scenario.vnasId,
  name: scenario.name,
  airport: scenario.airportCode || null,
  studentPosition: scenario.studentPositionVnasId,
  minimumRating: scenario.minimumRating || null,
  removed: scenario.removed === true,
})

/** Every scenario, removed ones included, by name. */
export async function scenariosDocument(req: PayloadRequest): Promise<ScenariosDocument> {
  const { docs } = await req.payload.find({
    collection: 'atctrainer-scenarios',
    // Past access: ICT reads this by its token, with no account (payload 0006).
    overrideAccess: true,
    pagination: false,
    sort: ['name', 'vnasId'],
    depth: 0,
    // All but `raw`, the whole of each scenario as vNAS gave it.
    select: { raw: false },
    req,
  })
  return {
    scenarios: docs.map((scenario) => ({
      ...summaryOf(scenario),
      aircraftCount: aircraftOf(scenario).filter((aircraft) => !aircraft.removed).length,
    })),
  }
}

/** The scenario whose vNAS id the route names. */
export async function scenarioDocument(req: PayloadRequest): Promise<ScenarioDocument> {
  const { id } = req.routeParams as { id: string }
  const {
    docs: [scenario],
  } = await req.payload.find({
    collection: 'atctrainer-scenarios',
    // Past access: ICT reads this by its token, with no account (payload 0006).
    overrideAccess: true,
    where: { vnasId: { equals: id } },
    limit: 1,
    pagination: false,
    depth: 0,
    select: { raw: false },
    req,
  })
  if (!scenario) throw new NoSuchRecord('No such scenario.')
  return { ...summaryOf(scenario), aircraft: aircraftOf(scenario).map(servedAircraft) }
}
