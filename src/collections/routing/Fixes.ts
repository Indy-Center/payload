import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'
import { AREA_MARGIN_NMI } from '@/routing/adaptation/area'

const readOnly = { readOnly: true }

/**
 * Every fix and navaid in the FAA's NASR bundle, nationwide (ict 0024, 0027). Routing editors read
 * them; only the adaptation upload writes them, below access. New ones are inserted in batches,
 * under Payload (`insertFixes`), so a hook that a create runs, or a field kept in a table of its
 * own, would be missed there.
 */
export const Fixes: CollectionConfig = {
  slug: 'fixes',
  labels: { singular: 'Fix', plural: 'Fixes' },
  admin: {
    useAsTitle: 'fixId',
    defaultColumns: ['fixId', 'region', 'kind', 'inArea'],
    group: 'Routing',
  },
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  // Fixes in different regions share names.
  indexes: [{ fields: ['fixId', 'region'], unique: true }],
  fields: [
    {
      name: 'fixId',
      label: 'Fix ID',
      type: 'text',
      required: true,
      index: true,
      admin: readOnly,
    },
    {
      name: 'region',
      type: 'text',
      admin: { readOnly: true, description: 'The ICAO region code.' },
    },
    {
      name: 'kind',
      type: 'text',
      admin: { readOnly: true, description: 'WAYPOINT, or a navaid: VOR, TACAN, DME or NDB.' },
    },
    { name: 'name', type: 'text', admin: readOnly },
    {
      name: 'latitude',
      type: 'number',
      admin: { readOnly: true, description: 'Decimal degrees, north positive.' },
    },
    {
      name: 'longitude',
      type: 'number',
      admin: { readOnly: true, description: 'Decimal degrees, east positive.' },
    },
    {
      name: 'inArea',
      type: 'checkbox',
      admin: {
        readOnly: true,
        description: `Inside Indy Center's boundary or within ${AREA_MARGIN_NMI} nmi of it.`,
      },
    },
  ],
}
