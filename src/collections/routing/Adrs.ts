import type { CollectionConfig } from 'payload'
import { adrAccess } from '@/routing/access'
import { artccProblem } from '@/routing/artcc'

const readOnly = { readOnly: true }

/**
 * ERAM's adapted departure routes, as `ADR.xml` gives them (ict 0018, 0019): each replaces the
 * filed route from the departure airport to a transition fix. A center's routing editors read its
 * own; only the adaptation upload writes them, below access. Nothing in the CMS applies one to a
 * flight.
 */
export const Adrs: CollectionConfig = {
  slug: 'adrs',
  labels: { singular: 'ADR', plural: 'ADRs' },
  admin: {
    useAsTitle: 'adrId',
    defaultColumns: ['adrId', 'artcc', 'airports', 'routeString', 'order'],
    group: 'Routing',
  },
  access: adrAccess,
  // Two centers' files may each have a record of one id.
  indexes: [{ fields: ['artcc', 'adrId'], unique: true }],
  fields: [
    {
      name: 'artcc',
      label: 'Center',
      type: 'text',
      required: true,
      index: true,
      validate: artccProblem,
      admin: { readOnly: true, description: 'The center whose ADR.xml it came from.' },
    },
    {
      name: 'adrId',
      label: 'ADR ID',
      type: 'text',
      required: true,
      index: true,
      admin: readOnly,
    },
    {
      name: 'airports',
      type: 'relationship',
      relationTo: 'airports',
      hasMany: true,
      required: true,
      admin: { readOnly: true, description: 'The departure airports it applies to.' },
    },
    {
      name: 'routeString',
      type: 'text',
      admin: { readOnly: true, description: "In ERAM's dotted form. Empty on a silent record." },
    },
    {
      name: 'silentRouteString',
      type: 'text',
      admin: {
        readOnly: true,
        description: 'Set in place of the route string on a silent record.',
      },
    },
    { name: 'clearanceText', type: 'text', admin: readOnly },
    {
      name: 'procedure',
      type: 'text',
      admin: { readOnly: true, description: 'The departure procedure the route string uses.' },
    },
    {
      // The file's own ids: one creates no airway.
      name: 'airways',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'The airways the route string uses.' },
    },
    { name: 'lowerAltitude', type: 'number', required: true, admin: readOnly },
    { name: 'upperAltitude', type: 'number', required: true, admin: readOnly },
    {
      name: 'order',
      type: 'number',
      required: true,
      admin: { readOnly: true, description: 'Lower is preferred.' },
    },
    { name: 'autoRouteLimit', type: 'number', admin: readOnly },
    {
      name: 'aircraftClasses',
      type: 'relationship',
      relationTo: 'aircraft-classes',
      hasMany: true,
      admin: { readOnly: true, description: 'Empty means any aircraft.' },
    },
    {
      name: 'excludedAircraftClasses',
      type: 'relationship',
      relationTo: 'aircraft-classes',
      hasMany: true,
      admin: { readOnly: true, description: 'The ADR is not for an aircraft in any of these.' },
    },
    {
      name: 'navRequirements',
      type: 'array',
      admin: readOnly,
      fields: [
        { name: 'criteria', type: 'relationship', relationTo: 'nav-criteria', required: true },
        { name: 'priority', type: 'number' },
      ],
    },
    { name: 'contentCriteria', type: 'text', hasMany: true, admin: readOnly },
    { name: 'protectedAreaOverwrite', type: 'text', admin: readOnly },
    {
      name: 'transitionFixes',
      type: 'array',
      admin: { readOnly: true, description: 'Where the ADR may end and the filed route carry on.' },
      fields: [
        { name: 'fix', type: 'text' },
        { name: 'region', type: 'text' },
        {
          name: 'kind',
          type: 'select',
          options: [
            { label: 'Explicit', value: 'explicit' },
            { label: 'Implicit', value: 'implicit' },
            { label: 'Append', value: 'append' },
          ],
        },
        { name: 'index', type: 'number' },
        { name: 'procedure', type: 'text' },
      ],
    },
    {
      name: 'crossingLines',
      type: 'array',
      admin: {
        readOnly: true,
        description: 'A filed route that crosses a line is treated as going to its transition fix.',
      },
      fields: [
        { name: 'lineId', label: 'Line ID', type: 'text' },
        { name: 'transitionFix', type: 'text' },
        { name: 'region', type: 'text' },
        {
          name: 'distance',
          type: 'number',
          admin: { description: 'Nautical miles along the route from the airport.' },
        },
        { name: 'lowerAltitude', type: 'number' },
        { name: 'upperAltitude', type: 'number' },
        // The file's own identifiers and class codes: a line creates no airport and no class.
        { name: 'airports', type: 'text', hasMany: true },
        {
          name: 'classCriteria',
          label: 'Aircraft classes',
          type: 'array',
          admin: { description: 'With none included, any aircraft but the excluded ones.' },
          fields: [
            {
              // Empty only on one from before lines had it, whose class had none, until an
              // ADR.xml upload sets it.
              name: 'facility',
              type: 'text',
            },
            { name: 'code', type: 'text', required: true },
            { name: 'excluded', type: 'checkbox' },
          ],
        },
        {
          name: 'applicability',
          type: 'select',
          options: [
            { label: 'Direct', value: 'direct' },
            { label: 'Adapted', value: 'adapted' },
            { label: 'Direct or adapted', value: 'direct-or-adapted' },
          ],
        },
        {
          name: 'prefersLine',
          type: 'checkbox',
          admin: {
            description: 'The line is preferred over a transition fix found in the filed route.',
          },
        },
        {
          name: 'routeListKind',
          type: 'select',
          options: [
            { label: 'Required', value: 'required' },
            { label: 'Prohibited', value: 'prohibited' },
          ],
        },
        {
          name: 'routeList',
          type: 'array',
          fields: [
            { name: 'type', type: 'text' },
            // Not `id`: Payload would take that as the row's own key, unique in the whole table.
            { name: 'routeId', label: 'Route ID', type: 'text' },
          ],
        },
        {
          name: 'points',
          type: 'array',
          admin: { description: 'Decimal degrees, north and east positive.' },
          fields: [
            { name: 'latitude', type: 'number' },
            { name: 'longitude', type: 'number' },
          ],
        },
      ],
    },
    { name: 'faaComment', label: 'FAA comment', type: 'textarea', admin: readOnly },
  ],
}
