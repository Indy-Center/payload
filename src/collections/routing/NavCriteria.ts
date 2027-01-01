import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'
import { owned } from '@/routing/adaptation/named-records'

/**
 * What each navigation criteria requires of a flight, as ERAM's `IERRCriteria.xml` defines it (ict
 * 0017), every facility's. Routing editors read them; only the adaptation upload writes them, below
 * access.
 */
export const NavCriteria: CollectionConfig = {
  slug: 'nav-criteria',
  labels: { singular: 'Navigation criteria', plural: 'Navigation criteria' },
  admin: {
    useAsTitle: 'title',
    listSearchableFields: ['title'],
    defaultColumns: ['eramId', 'facility', 'group', 'defined'],
    group: 'Routing',
  },
  // An id is unique only within its facility: two centers' files may each have one.
  indexes: [{ fields: ['facility', 'eramId'], unique: true }],
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  fields: [
    // Its name in the admin: the facility tells two centers' criteria of one id apart in a picker.
    {
      name: 'title',
      type: 'text',
      index: true,
      admin: { hidden: true },
      hooks: {
        beforeChange: [
          ({ data, originalDoc }) =>
            owned(data?.facility ?? originalDoc?.facility, data?.eramId ?? originalDoc?.eramId),
        ],
      },
    },
    {
      name: 'facility',
      type: 'text',
      required: true,
      index: true,
      admin: { readOnly: true, description: 'The center that owns the criteria.' },
    },
    {
      name: 'eramId',
      label: 'ERAM ID',
      type: 'text',
      required: true,
      index: true,
      admin: { readOnly: true },
    },
    {
      // False for one a route names that the last IERRCriteria.xml didn't have.
      name: 'defined',
      type: 'checkbox',
      defaultValue: true,
      admin: { readOnly: true, description: 'Defined by the last uploaded IERRCriteria.xml.' },
    },
    {
      name: 'group',
      label: 'Equipment group',
      type: 'text',
      admin: { readOnly: true },
    },
    {
      name: 'groupFacility',
      label: 'Equipment group’s facility',
      type: 'text',
      admin: { readOnly: true, description: 'The center that owns the group.' },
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
      name: 'surveillanceList',
      label: 'Surveillance, as written',
      type: 'text',
      admin: { readOnly: true, description: "The group's ICAOSurvList, as the file writes it." },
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
    {
      name: 'advancedNavCapabilityList',
      label: 'Advanced navigation capabilities',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'The codes a flight plan files in NAV/.' },
    },
  ],
}
