import type { Endpoint } from 'payload'
import { adrsDocument } from './adrs'
import { aircraftClassesDocument } from './aircraft-classes'
import { cdrsDocument } from './cdrs'
import { credentialsDocument } from './credentials'
import { navCriteriaDocument } from './nav-criteria'
import { airwaysDocument, departureProceduresDocument, fixesDocument } from './navigation'
import { positionsDocument } from './positions'
import { publicRead } from './read'
import { routesDocument } from './routes'

/**
 * The public reads under `/api/public/v1/`, each one `publicRead(name, build, { maxAge })` from
 * `./read`. Decision 0005 lists what is public and what is not.
 */
export const publicEndpoints: Endpoint[] = [
  publicRead('credentials', credentialsDocument, { maxAge: 300 }),
  publicRead('positions', positionsDocument, { maxAge: 300 }),
  publicRead('routes', routesDocument, { maxAge: 300 }),
  publicRead('aircraft-classes', aircraftClassesDocument, { maxAge: 300 }),
  publicRead('nav-criteria', navCriteriaDocument, { maxAge: 300 }),
  publicRead('adrs', adrsDocument, { maxAge: 300 }),
  publicRead('cdrs', cdrsDocument, { maxAge: 300 }),
  publicRead('fixes', fixesDocument, { maxAge: 300 }),
  publicRead('airways', airwaysDocument, { maxAge: 300 }),
  publicRead('departure-procedures', departureProceduresDocument, { maxAge: 300 }),
]
