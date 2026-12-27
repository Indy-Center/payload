import type { CollectionConfig, Field } from 'payload'
import { routingAccess } from '@/routing/access'

const readOnly = { readOnly: true }

/** The fields of one fix in a list kept in route order. */
export const fixFields = (): Field[] => [
  { name: 'fixId', label: 'Fix ID', type: 'text' },
  { name: 'region', type: 'text' },
]

/**
 * The departure procedures ZID controls, from the FAA's NASR bundle (ict 0020, 0024). Routing
 * editors read them; only the adaptation upload writes them, below access.
 */
export const DepartureProcedures: CollectionConfig = {
  slug: 'departure-procedures',
  labels: { singular: 'Departure procedure', plural: 'Departure procedures' },
  admin: {
    useAsTitle: 'procedureId',
    defaultColumns: ['procedureId', 'rnav'],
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
      name: 'rnav',
      label: 'RNAV',
      type: 'checkbox',
      admin: { readOnly: true, description: "The FAA's RNAV flag for the procedure." },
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
        // Kept as text, its ICAO code where NASR gives one: a procedure creates no airport.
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
