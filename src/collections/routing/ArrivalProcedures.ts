import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'
import { fixFields } from './DepartureProcedures'

const readOnly = { readOnly: true }

/**
 * Every arrival procedure in the country, from the FAA's NASR bundle (ict 0024), for checking
 * stored routes against and for ICT's route map (ict 0020, 0027). Routing editors read them; only
 * the adaptation upload writes them, below access.
 */
export const ArrivalProcedures: CollectionConfig = {
  slug: 'arrival-procedures',
  labels: { singular: 'Arrival procedure', plural: 'Arrival procedures' },
  admin: {
    useAsTitle: 'procedureId',
    defaultColumns: ['procedureId', 'rnav', 'airports'],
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
      name: 'airports',
      type: 'text',
      hasMany: true,
      admin: { readOnly: true, description: 'The airports it serves, as the FAA lists them.' },
    },
    {
      name: 'commonRoute',
      type: 'array',
      admin: {
        readOnly: true,
        description: 'The fixes every arrival flies before the runways part, in route order.',
      },
      fields: fixFields(),
    },
    {
      name: 'transitions',
      type: 'array',
      admin: { readOnly: true, description: 'From where the arrival starts to the common route.' },
      fields: [
        { name: 'transitionId', label: 'Transition ID', type: 'text' },
        { name: 'fixes', type: 'array', fields: fixFields() },
      ],
    },
  ],
}
