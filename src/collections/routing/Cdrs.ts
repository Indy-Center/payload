import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'

const readOnly = { readOnly: true }

/**
 * The FAA's coded departure routes departing Indy Center, a field per column of `codedswap_db.csv`
 * (ict 0013, 0023). Routing editors read them; only the adaptation upload writes them, below access.
 */
export const Cdrs: CollectionConfig = {
  slug: 'cdrs',
  labels: { singular: 'CDR', plural: 'CDRs' },
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'origin', 'destination', 'routeString'],
    group: 'Routing',
  },
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  fields: [
    { name: 'code', type: 'text', required: true, unique: true, index: true, admin: readOnly },
    // Plain text, not an airport relationship: most destinations aren't in that collection, and a
    // CDR is never refused for one.
    { name: 'origin', type: 'text', required: true, index: true, admin: readOnly },
    { name: 'destination', type: 'text', required: true, index: true, admin: readOnly },
    { name: 'departureFix', type: 'text', admin: readOnly },
    { name: 'routeString', type: 'text', required: true, admin: readOnly },
    { name: 'departureCenter', type: 'text', admin: readOnly },
    { name: 'arrivalCenter', type: 'text', admin: readOnly },
    { name: 'traversedCenters', type: 'text', admin: readOnly },
    { name: 'coordinationRequired', type: 'checkbox', required: true, admin: readOnly },
    { name: 'play', type: 'text', admin: readOnly },
    {
      name: 'navEquipment',
      type: 'number',
      min: 1,
      max: 3,
      admin: {
        readOnly: true,
        description:
          '1 basic navigation, 2 RNAV departure or arrival procedures, 3 Q-routes or pitch and catch points.',
      },
    },
  ],
}
