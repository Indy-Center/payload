import { isDeepStrictEqual } from 'node:util'
import type { PayloadRequest } from 'payload'
import { bringInStep } from '@/courseware/atctrainer-pick'
import { inTransaction } from '@/courseware/edition-actions'
import { idOf } from '@/courseware/ids'
import type { AtctrainerScenario } from '@/payload-types'
import { aircraftOf } from './aircraft'
import { fetchZidScenarios, type VnasScenario } from './vnas'

/** How many scenarios a sync added, changed (un-removing counts) and marked removed. */
export type ScenariosSyncReport = { added: number; changed: number; removed: number }

/**
 * Brings the ATCTrainer scenarios in line with vNAS (courseware decision 0081), matched on vNAS
 * id: a new scenario is added and a changed one rewritten; a scenario gone from vNAS, or an
 * aircraft gone from its scenario, is marked removed with its last values, never deleted, and
 * unmarked if it comes back. The courses' scenarios that pick one are then brought in step with it
 * (`bringInStep`). All of it in one transaction, after the whole answer is checked, so a failure
 * leaves every record as it was. A failure is logged and thrown.
 *
 * Runs below access: the scenarios can't be written by hand, only by this.
 */
export async function syncAtctrainerScenarios(req: PayloadRequest): Promise<ScenariosSyncReport> {
  try {
    const fromVnas = await fetchZidScenarios()
    const report = await inTransaction(req, async () => {
      const applied = await apply(req, fromVnas)
      await bringInStep(req)
      return applied
    })
    req.payload.logger.info(
      `ATCTrainer scenarios synced from vNAS: ${report.added} added, ${report.changed} changed, ${report.removed} removed.`,
    )
    return report
  } catch (error) {
    req.payload.logger.error(
      { err: error },
      'ATCTrainer scenarios sync from vNAS failed; nothing changed.',
    )
    throw error
  }
}

async function apply(req: PayloadRequest, fromVnas: VnasScenario[]): Promise<ScenariosSyncReport> {
  const { payload } = req
  const below = { req, depth: 0, overrideAccess: true } as const
  const { docs: stored } = await payload.find({
    collection: 'atctrainer-scenarios',
    pagination: false,
    ...below,
  })
  const storedById = new Map(stored.map((scenario) => [scenario.vnasId, scenario]))
  const airportFor = await airportsByCode(req, fromVnas)
  const positionFor = await positionsByVnasId(req, fromVnas)

  const report: ScenariosSyncReport = { added: 0, changed: 0, removed: 0 }
  const adding: Parameters<typeof storedFrom>[] = []
  for (const scenario of fromVnas) {
    const related = {
      airport: airportFor.get(scenario.airportCode ?? '') ?? null,
      studentPosition: positionFor.get(scenario.studentPositionVnasId) ?? null,
    }
    const existing = storedById.get(scenario.vnasId)
    if (!existing) {
      adding.push([scenario, related])
    } else if (differs(existing, scenario, related)) {
      await payload.update({
        collection: 'atctrainer-scenarios',
        id: existing.id,
        data: storedFrom(scenario, related, existing),
        ...below,
      })
      report.changed++
    }
  }
  for (const added of adding) {
    await payload.create({
      collection: 'atctrainer-scenarios',
      data: storedFrom(...added),
      ...below,
    })
    report.added++
  }

  const inVnas = new Set(fromVnas.map((scenario) => scenario.vnasId))
  for (const scenario of stored) {
    if (inVnas.has(scenario.vnasId) || scenario.removed) continue
    await payload.update({
      collection: 'atctrainer-scenarios',
      id: scenario.id,
      data: { removed: true },
      ...below,
    })
    report.removed++
  }
  return report
}

/** The CMS's own records a scenario names, by id; null where the CMS has none. */
type Related = { airport: string | null; studentPosition: string | null }

/** What the sync stores of a scenario from vNAS, keeping the aircraft `existing` has and it lacks. */
function storedFrom(scenario: VnasScenario, related: Related, existing?: AtctrainerScenario) {
  const present = new Set(scenario.aircraft.map((aircraft) => aircraft.vnasId))
  const gone = existing
    ? aircraftOf(existing).filter((aircraft) => !present.has(aircraft.vnasId))
    : []
  return {
    ...scenario,
    ...related,
    aircraft: [...scenario.aircraft, ...gone.map((aircraft) => ({ ...aircraft, removed: true }))],
    removed: false,
  }
}

/** Everything else stored of a scenario is read from `raw`. */
const differs = (existing: AtctrainerScenario, scenario: VnasScenario, related: Related) =>
  existing.removed === true ||
  (existing.minimumRating ?? null) !== scenario.minimumRating ||
  idOf(existing.airport) !== related.airport ||
  idOf(existing.studentPosition) !== related.studentPosition ||
  !isDeepStrictEqual(existing.raw, asStored(scenario.raw))

/** JSON as the database gives it back: a `-0` in vNAS's answer is stored as 0. */
const asStored = (json: unknown): unknown => JSON.parse(JSON.stringify(json))

/** The airport of each code the scenarios give: the one whose FAA identifier it is, else ICAO. */
async function airportsByCode(req: PayloadRequest, scenarios: VnasScenario[]) {
  const codes = [...new Set(scenarios.flatMap(({ airportCode }) => airportCode ?? []))]
  const found = new Map<string, string>()
  if (codes.length === 0) return found
  const { docs } = await req.payload.find({
    collection: 'airports',
    where: { or: [{ faa: { in: codes } }, { icao: { in: codes } }] },
    pagination: false,
    depth: 0,
    select: { faa: true, icao: true },
    // Whoever syncs may not be allowed to read airports.
    overrideAccess: true,
    req,
  })
  for (const { id, icao } of docs) if (icao) found.set(icao, id)
  for (const { id, faa } of docs) if (faa) found.set(faa, id)
  return found
}

/** The position of each vNAS id the scenarios give, retired or not. */
async function positionsByVnasId(req: PayloadRequest, scenarios: VnasScenario[]) {
  const { docs } = await req.payload.find({
    collection: 'positions',
    where: { vnasId: { in: scenarios.map((scenario) => scenario.studentPositionVnasId) } },
    pagination: false,
    depth: 0,
    select: { vnasId: true },
    overrideAccess: true,
    req,
  })
  return new Map(docs.map(({ id, vnasId }) => [vnasId, id]))
}
