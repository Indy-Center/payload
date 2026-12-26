import type { CollectionConfig, Field } from 'payload'
import { routingAccess } from '@/routing/access'

const readOnly = { readOnly: true }

/** The fields of one fix in a list kept in route order. */
const fixFields = (): Field[] => [
  { name: 'fixId', label: 'Fix ID', type: 'text' },
  { name: 'region', type: 'text' },
]

/**
 * The departure procedures ZID controls, as ERAM's `DP.xml` gives them (ict 0020, 0023). Routing
 * editors read them; only the adaptation upload writes them, below access.
 */
export const DepartureProcedures: CollectionConfig = {
  slug: 'departure-procedures',
  labels: { singular: 'Departure procedure', plural: 'Departure procedures' },
  admin: {
    useAsTitle: 'procedureId',
    defaultColumns: ['procedureId', 'navCriteria'],
    group: 'Routing',
  },
  access: { ...routingAccess, create: () => false, update: () => false, delete: () => false },
  fields: [
    {
      name: 'procedureId',
      label: 'Procedure ID',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: readOnly,
    },
    {
      name: 'navCriteria',
      label: 'Navigation criteria',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'ERAM ids, as the file gives them.' },
    },
    {
      name: 'commonRoute',
      type: 'array',
      admin: { readOnly: true, description: 'The fixes every departure flies, in route order.' },
      fields: fixFields(),
    },
    {
      name: 'airports',
      type: 'array',
      admin: readOnly,
      fields: [
        // The file's own identifier: a procedure creates no airport.
        { name: 'airport', type: 'text' },
        {
          name: 'runwayTransitions',
          type: 'array',
          fields: [
            { name: 'transitionId', label: 'Transition ID', type: 'text' },
            {
              name: 'fixes',
              type: 'array',
              // The generated name would take its constraints past Postgres's 63 characters.
              dbName: 'departure_procedures_runway_transition_fixes',
              fields: fixFields(),
            },
          ],
        },
      ],
    },
    {
      name: 'transitions',
      type: 'array',
      admin: { readOnly: true, description: 'From the common route to where the procedure ends.' },
      fields: [
        { name: 'transitionId', label: 'Transition ID', type: 'text' },
        { name: 'fixes', type: 'array', fields: fixFields() },
      ],
    },
  ],
}
