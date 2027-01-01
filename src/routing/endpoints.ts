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
import { routingRead, routingReadV2 } from './read'
import { scenarioDocument, scenariosDocument } from './scenarios'
import { adarsV2 } from './v2/adars'
import { adrsV2 } from './v2/adrs'
import { aircraftClassesV2 } from './v2/aircraft-classes'
import { navCriteriaV2 } from './v2/nav-criteria'

/**
 * The guarded reads under `/api/routing/v1/` and `/api/routing/v2/`, each one `routingRead` or
 * `routingReadV2` of its name and build, from `./read` (payload decision 0006).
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
  routingReadV2('adars', adarsV2),
  routingReadV2('adrs', adrsV2),
  routingReadV2('aircraft-classes', aircraftClassesV2),
  routingReadV2('nav-criteria', navCriteriaV2),
]
