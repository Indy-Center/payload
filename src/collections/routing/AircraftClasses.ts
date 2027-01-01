import type { CollectionConfig } from 'payload'
import { routingAccess } from '@/routing/access'
import {
  editedSinceUploadField,
  markEdited,
  refuseDeleteWhileUsed,
} from '@/routing/edited-since-upload'
import {
  carriersProblem,
  codeProblem,
  normaliseTypes,
  typesProblem,
  upperCase,
} from '@/routing/aircraft-class'

/**
 * A group of aircraft types, or of carriers, a route is valid for (routing decisions 0002, 0009),
 * edited by hand or filled from an upload. The guarded aircraft-classes read serves each one's code,
 * label, types and carriers.
 */
export const AircraftClasses: CollectionConfig = {
  slug: 'aircraft-classes',
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'label'],
    group: 'Routing',
  },
  access: routingAccess,
  hooks: {
    beforeChange: [
      ({ data, originalDoc, operation, context }) =>
        markEdited({ data, originalDoc, operation, context, counts: ['types', 'carriers'] }),
    ],
    beforeDelete: [
      refuseDeleteWhileUsed(
        'aircraft-classes',
        (found) => found.code,
        (id) => ({ aircraftClasses: { equals: id } }),
      ),
    ],
  },
  fields: [
    {
      name: 'code',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      hooks: { beforeValidate: [({ value }) => upperCase(value)] },
      validate: (value: string | null | undefined) => codeProblem(value),
      admin: { description: 'Upper-case letters and digits, such as NATJ.' },
    },
    {
      name: 'label',
      type: 'text',
      admin: { description: 'A plain name, such as Jets.' },
    },
    {
      // A list of values, each stored as its own row: NATP has 1,853 types, too many to edit as
      // an array's rows.
      name: 'types',
      type: 'text',
      hasMany: true,
      hooks: { beforeValidate: [({ value }) => normaliseTypes(value)] },
      validate: (value: unknown) => typesProblem(value as string[] | null | undefined),
      admin: {
        description: 'ICAO aircraft types, two to four letters or digits, such as B738.',
      },
    },
    {
      name: 'carriers',
      type: 'text',
      hasMany: true,
      hooks: { beforeValidate: [({ value }) => normaliseTypes(value)] },
      validate: (value: unknown) => carriersProblem(value as string[] | null | undefined),
      admin: {
        description:
          'Three-letter airline codes, such as DAL. A flight fits the class by its type or by its carrier.',
      },
    },
    editedSinceUploadField,
  ],
}
