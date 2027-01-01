import type { CollectionConfig, NumberField, Where } from 'payload'
import { aircraftClassAccess } from '@/routing/access'
import { CENTER } from '@/routing/adaptation/center'
import {
  editedSinceUploadField,
  markEdited,
  refuseDeleteWhileUsed,
} from '@/routing/edited-since-upload'
import {
  carriersProblem,
  codeProblem,
  facilityProblem,
  normaliseTypes,
  typesProblem,
  upperCase,
} from '@/routing/aircraft-class'

const limit = (name: string, label: string, description: string): NumberField => ({
  name,
  label,
  type: 'number',
  admin: { description },
})

/** The routes, or the ADRs, that include or exclude the class. */
const namingClass = (id: number | string): Where => ({
  or: [{ aircraftClasses: { equals: id } }, { excludedAircraftClasses: { equals: id } }],
})

/**
 * A group of aircraft ERAM's records name by facility and code (routing decisions 0002, 0009),
 * edited by hand or filled from an upload, which stores every facility's. It holds the four filters
 * of the files' schema, each as the file writes it; one the class doesn't have is empty.
 */
export const AircraftClasses: CollectionConfig = {
  slug: 'aircraft-classes',
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'facility', 'label', 'defined'],
    group: 'Routing',
  },
  indexes: [{ fields: ['facility', 'code'], unique: true }],
  access: aircraftClassAccess,
  hooks: {
    beforeChange: [
      ({ data, originalDoc, operation, context }) =>
        markEdited({
          data,
          originalDoc,
          operation,
          context,
          counts: ['types', 'carriers', 'engineTypes', 'performance'],
        }),
    ],
    beforeDelete: [
      refuseDeleteWhileUsed('aircraft-classes', (found) => found.code, namingClass, namingClass),
    ],
  },
  fields: [
    {
      // Empty only on a class from before classes had one, until an ACCriteria.xml upload sets it.
      name: 'facility',
      type: 'text',
      index: true,
      defaultValue: CENTER,
      hooks: { beforeValidate: [({ value }) => upperCase(value)] },
      validate: (
        value: string | null | undefined,
        { operation, previousValue }: { operation?: string; previousValue?: string | null },
      ) => facilityProblem(value, { operation, stored: previousValue }),
      admin: { description: 'Who owns the class: NAT for a national one, else a center.' },
    },
    {
      name: 'code',
      type: 'text',
      required: true,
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
      admin: { description: 'Airline codes, such as DAL.' },
    },
    {
      name: 'engineTypes',
      type: 'select',
      hasMany: true,
      options: [
        { label: 'Piston (P)', value: 'P' },
        { label: 'Turboprop (T)', value: 'T' },
        { label: 'Jet (J)', value: 'J' },
      ],
    },
    {
      name: 'performance',
      type: 'group',
      admin: { description: 'How fast the aircraft climbs, descends or flies.' },
      fields: [
        {
          name: 'climbDescentIndicator',
          label: 'Climb or descent',
          type: 'select',
          options: [
            { label: 'Climb', value: 'CLIMB' },
            { label: 'Descent', value: 'DESCENT' },
          ],
        },
        limit('referenceAltitude', 'Reference altitude', 'Hundreds of feet.'),
        limit('minAltitudeRate', 'Minimum altitude rate', 'Feet per minute.'),
        limit('maxAltitudeRate', 'Maximum altitude rate', 'Feet per minute.'),
        limit('minSpeedTas', 'Minimum true airspeed', 'Knots.'),
        limit('maxSpeedTas', 'Maximum true airspeed', 'Knots.'),
      ],
    },
    {
      // False only for a class a record names that no file has defined.
      name: 'defined',
      type: 'checkbox',
      defaultValue: true,
      admin: { readOnly: true, description: 'Defined by an uploaded file, or made by an editor.' },
    },
    editedSinceUploadField,
  ],
}
