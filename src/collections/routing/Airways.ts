import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'

const readOnly = { readOnly: true }

/**
 * The airways with at least one stored fix, as ERAM's `Airway.xml` gives them (ict 0020, 0023).
 * Routing editors read them; only the adaptation upload writes them, below access.
 */
export const Airways: CollectionConfig = {
  slug: 'airways',
  labels: { singular: 'Airway', plural: 'Airways' },
  admin: {
    useAsTitle: 'airwayId',
    defaultColumns: ['airwayId', 'lowerAltitude', 'upperAltitude'],
    group: 'Routing',
  },
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  fields: [
    {
      name: 'airwayId',
      label: 'Airway ID',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: readOnly,
    },
    { name: 'lowerAltitude', type: 'number', admin: readOnly },
    { name: 'upperAltitude', type: 'number', admin: readOnly },
    {
      name: 'fixes',
      type: 'array',
      admin: {
        readOnly: true,
        description: 'Every fix of the airway, in route order, whether or not the CMS stores it.',
      },
      fields: [
        { name: 'fixId', label: 'Fix ID', type: 'text' },
        { name: 'region', type: 'text' },
      ],
    },
  ],
}
