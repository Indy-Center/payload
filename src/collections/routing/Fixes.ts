import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'
import { AREA_MARGIN_NMI } from '@/routing/adaptation/area'

const readOnly = { readOnly: true }

/**
 * The fixes and navaids of Indy Center's area, and those outside it that an ADR or a kept departure
 * procedure names, from the FAA's NASR bundle (ict 0020, 0024). Routing editors read them; only
 * the adaptation upload writes them, below access.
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
