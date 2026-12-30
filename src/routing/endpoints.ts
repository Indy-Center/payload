import type { Endpoint } from 'payload'
import { adrsDocument } from '@/public/adrs'
import { aircraftClassesDocument } from '@/public/aircraft-classes'
import { cdrsDocument } from '@/public/cdrs'
import { navCriteriaDocument } from '@/public/nav-criteria'
import {
  airwaysDocument,
  arrivalProceduresDocument,
  departureProceduresDocument,
  fixesDocument,
} from '@/public/navigation'
import { adarsDocument, airportsDocument } from './documents'
import { routingRead } from './read'
import { scenarioDocument, scenariosDocument } from './scenarios'

/**
 * The guarded reads under `/api/routing/v1/`, each one `routingRead(name, build)` from `./read`
 * (payload decision 0006). All but `airports`, `arrival-procedures` and the two `scenarios` reads,
 * which have no public read, are built by the function their public read uses, so the two can't
 * drift while both are served.
 */
export const routingEndpoints: Endpoint[] = [
  routingRead('adars', adarsDocument),
  routingRead('aircraft-classes', aircraftClassesDocument),
  routingRead('nav-criteria', navCriteriaDocument),
  routingRead('adrs', adrsDocument),
  routingRead('cdrs', cdrsDocument),
  routingRead('fixes', fixesDocument),
  routingRead('airways', airwaysDocument),
  routingRead('departure-procedures', departureProceduresDocument),
  routingRead('arrival-procedures', arrivalProceduresDocument),
  routingRead('airports', airportsDocument),
  routingRead('scenarios', scenariosDocument),
  routingRead('scenarios/:id', scenarioDocument),
]
