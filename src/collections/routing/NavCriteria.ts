import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'

/**
 * What each of ZID's navigation criteria requires of a flight, as ERAM's `IERRCriteria.xml` defines
 * it (ict 0017). Routing editors read them; only the adaptation upload writes them, below access.
 */
export const NavCriteria: CollectionConfig = {
  slug: 'nav-criteria',
  labels: { singular: 'Navigation criteria', plural: 'Navigation criteria' },
  admin: {
    useAsTitle: 'eramId',
    defaultColumns: ['eramId', 'group'],
    group: 'Routing',
  },
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  fields: [
    {
      name: 'eramId',
      label: 'ERAM ID',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { readOnly: true },
    },
    {
      name: 'group',
      label: 'Equipment group',
      type: 'text',
      admin: { readOnly: true },
    },
    {
      name: 'equipmentAnyOf',
      label: 'Equipment, any one of',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'Item 10a letters.' },
    },
    {
      name: 'equipmentAllOf',
      label: 'Equipment, all of',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'Item 10a letters.' },
    },
    {
      name: 'surveillanceAnyOf',
      label: 'Surveillance, any one of',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'Item 10b codes, as the file writes them.' },
    },
    {
      name: 'qualificationJoin',
      label: 'Qualifications needed',
      type: 'select',
      options: [
        { label: 'All', value: 'all' },
        { label: 'Any one', value: 'any' },
      ],
      admin: { readOnly: true },
    },
    {
      name: 'qualifications',
      label: 'Navigation qualifications',
      type: 'array',
      admin: { readOnly: true },
      fields: [
        { name: 'navClass', label: 'Class', type: 'text' },
        { name: 'phase', type: 'text' },
        { name: 'level', type: 'number' },
        { name: 'method', type: 'text' },
      ],
    },
  ],
}
