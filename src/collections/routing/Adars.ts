import { randomUUID } from 'node:crypto'
import type {
  CollectionConfig,
  DateFieldValidation,
  NumberField,
  NumberFieldSingleValidation,
  TextFieldSingleValidation,
} from 'payload'
import type { User } from '@/payload-types'
import { adarAccess } from '@/routing/access'
import { artccProblem, artccValue, makersCenterProblem, onlyCenter } from '@/routing/artcc'
import { editedSinceUploadField, markEdited } from '@/routing/edited-since-upload'
import {
  ARRIVAL_MESSAGE,
  DEPARTURE_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
  altitudeProblem,
  eventOrderProblem,
  eventPartsProblem,
  hasEntries,
  isWhole,
  navRequirementsProblem,
  orderProblem,
  routeStringValue,
  storedRouteStringProblem,
  type EventParts,
} from '@/routing/route'

const NOT_AN_EDIT = [
  'adminComment',
  'artcc',
  'editedSinceUpload',
  'publicId',
  'id',
  'createdAt',
  'updatedAt',
]
const countsAsEdit = (field: string) => !NOT_AN_EDIT.includes(field)

type Sibling = {
  lowerAltitude?: number | null
  upperAltitude?: number | null
  event?: EventParts
  source?: string | null
  silentRouteString?: string | null
}

/** A field only ADAR.xml fills: shown on its routes, and not for editing. */
const fromFileOnly = {
  readOnly: true,
  condition: (data: { source?: string | null } | undefined) => data?.source === 'adar',
}

const altitude = (name: 'lowerAltitude' | 'upperAltitude', defaultValue: number): NumberField => ({
  name,
  type: 'number',
  required: true,
  defaultValue,
  validate: (value: number | null | undefined, { siblingData }) => {
    const data = siblingData as Sibling
    return altitudeProblem(value, { lower: data.lowerAltitude, upper: data.upperAltitude })
  },
  admin: { description: 'Whole feet, 0 to 99,900.' },
})

const eventParts: TextFieldSingleValidation = (_, { siblingData }) =>
  eventPartsProblem(siblingData as EventParts)

const eventOrder: DateFieldValidation = (_, { siblingData }) =>
  eventOrderProblem(siblingData as EventParts)

/**
 * A route (routing decisions 0001, 0005, 0006, 0007): one route string, the airports it leaves
 * and the airports it arrives at. Edited by hand, or filled from an upload. Named `adars`, beside
 * the ADRs and CDRs, though RMT, manual and event routes are in it too, told apart by `source`
 * (payload decision 0006).
 */
export const Adars: CollectionConfig = {
  slug: 'adars',
  labels: { singular: 'ADAR route', plural: 'ADAR routes' },
  admin: {
    useAsTitle: 'routeString',
    defaultColumns: ['routeString', 'source', 'artcc', 'departures', 'arrivals', 'order'],
    listSearchableFields: ['routeString', 'silentRouteString'],
    group: 'Routing',
    components: {
      edit: {
        beforeDocumentControls: ['/components/admin/routing/KeepRefusedFields#KeepRefusedFields'],
      },
    },
  },
  access: adarAccess,
  // Two centers' files may each have a record of one id.
  indexes: [{ fields: ['artcc', 'adarId'], unique: true }],
  hooks: {
    // Only an `adar` route is overwritten by the next upload; the admin comment survives it.
    beforeChange: [
      ({ data, originalDoc, operation, context }) =>
        originalDoc?.source === 'adar'
          ? markEdited({ data, originalDoc, operation, context, counts: countsAsEdit })
          : data,
    ],
  },
  fields: [
    {
      name: 'adarNote',
      type: 'ui',
      admin: {
        components: { Field: '/components/admin/routing/AdarNote#AdarNote' },
        condition: (data) => data?.source === 'adar',
        disableListColumn: true,
      },
    },
    {
      // Only the upload sets `adar`; the form's own value is `manual`, shown read-only.
      name: 'source',
      type: 'select',
      required: true,
      defaultValue: 'manual',
      options: [
        { label: 'ADAR', value: 'adar' },
        { label: 'RMT', value: 'rmt' },
        { label: 'Manual', value: 'manual' },
      ],
      access: { create: () => false, update: () => false },
      admin: { readOnly: true },
    },
    {
      // A route made by hand takes its maker's center; one holding several chooses, in the form.
      name: 'artcc',
      label: 'Center',
      type: 'text',
      required: true,
      index: true,
      defaultValue: ({ user }) => onlyCenter(user as User | null),
      hooks: { beforeValidate: [({ value }) => artccValue(value)] },
      validate: ((value, { operation, overrideAccess, req }) =>
        operation === 'create' && !overrideAccess
          ? makersCenterProblem(value, req.user as User | null)
          : artccProblem(value)) satisfies TextFieldSingleValidation,
      access: { update: () => false },
      admin: {
        components: { Field: '/components/admin/routing/RouteCenter#RouteCenter' },
        description: 'The center whose route it is. It is set when the route is made.',
      },
    },
    {
      name: 'adarId',
      type: 'text',
      index: true,
      hooks: {
        // A copy is a manual route, and the id is its original's.
        beforeDuplicate: [() => null],
        beforeValidate: [
          ({ value }) => (typeof value === 'string' ? value.trim() || null : (value ?? null)),
        ],
      },
      admin: {
        readOnly: true,
        description: "The route's id in the ADAR file. A manual route has none.",
      },
    },
    {
      // What the adars read serves as `id` for a route with no `adarId`.
      name: 'publicId',
      type: 'text',
      unique: true,
      index: true,
      admin: { hidden: true },
      hooks: {
        beforeChange: [
          // Made on create whatever was sent, and never changed after (routing 0008).
          ({ value, previousValue, operation }) =>
            operation === 'create' ? randomUUID() : (previousValue ?? value),
        ],
      },
    },
    {
      // Required but on a silent route.
      name: 'routeString',
      type: 'text',
      hooks: { beforeValidate: [({ value }) => routeStringValue(value)] },
      validate: (value: string | null | undefined, { siblingData }: { siblingData: Sibling }) =>
        storedRouteStringProblem(value, siblingData),
      admin: { description: "In ADAR's dotted form, such as ..OWEBO..NUSMM.ANTHM5." },
    },
    {
      name: 'silentRouteString',
      type: 'text',
      admin: {
        ...fromFileOnly,
        description: 'Set in place of the route string on a silent route.',
      },
    },
    { name: 'clearanceText', type: 'text', admin: fromFileOnly },
    {
      name: 'departures',
      type: 'relationship',
      relationTo: 'airports',
      hasMany: true,
      required: true,
      validate: (value: unknown) => (hasEntries(value) ? true : DEPARTURE_MESSAGE),
    },
    {
      name: 'arrivals',
      type: 'relationship',
      relationTo: 'airports',
      hasMany: true,
      required: true,
      validate: (value: unknown) => (hasEntries(value) ? true : ARRIVAL_MESSAGE),
    },
    altitude('lowerAltitude', 0),
    altitude('upperAltitude', 99900),
    {
      name: 'aircraftClasses',
      type: 'relationship',
      relationTo: 'aircraft-classes',
      hasMany: true,
      admin: { description: 'Leave empty for any aircraft.' },
    },
    {
      name: 'excludedAircraftClasses',
      type: 'relationship',
      relationTo: 'aircraft-classes',
      hasMany: true,
      admin: { description: 'The route is not for an aircraft in any of these.' },
    },
    {
      name: 'navRequirements',
      type: 'array',
      validate: (value: unknown) =>
        navRequirementsProblem(value as { criteria?: unknown }[] | null | undefined),
      fields: [
        {
          name: 'criteria',
          type: 'relationship',
          relationTo: 'nav-criteria',
          required: true,
        },
        {
          name: 'priority',
          type: 'number',
          validate: (value: number | null | undefined) =>
            value == null || isWhole(value) ? true : WHOLE_NUMBER_MESSAGE,
        },
      ],
    },
    {
      name: 'order',
      type: 'number',
      validate: ((value, { siblingData }) =>
        orderProblem(value, (siblingData as Sibling).event)) satisfies NumberFieldSingleValidation,
      admin: { description: 'Lower is preferred. Required unless the route is for an event.' },
    },
    {
      name: 'autoRouteLimit',
      type: 'number',
      validate: (value: number | null | undefined) =>
        value == null || isWhole(value) ? true : WHOLE_NUMBER_MESSAGE,
      admin: { description: "ADAR's AutoRouteLimit. Not published." },
    },
    { name: 'departureContentCriteria', type: 'text', hasMany: true, admin: fromFileOnly },
    { name: 'destinationContentCriteria', type: 'text', hasMany: true, admin: fromFileOnly },
    {
      name: 'transmittedAltitudes',
      type: 'array',
      admin: {
        ...fromFileOnly,
        description:
          'The altitude sent to the next center for a flight between the two altitudes. In hundreds of feet, as ERAM writes them.',
      },
      fields: [
        { name: 'lowerAltitude', type: 'number', required: true },
        { name: 'upperAltitude', type: 'number', required: true },
        { name: 'transmittedAltitude', type: 'number', required: true },
        { name: 'transmittedAltitudeFix', type: 'text' },
      ],
    },
    { name: 'faaComment', type: 'textarea', admin: fromFileOnly },
    { name: 'adminComment', type: 'textarea' },
    {
      name: 'event',
      type: 'group',
      admin: { description: 'Start routing 30–45 minutes before the event begins.' },
      fields: [
        {
          name: 'name',
          type: 'text',
          validate: eventParts,
        },
        {
          name: 'start',
          type: 'date',
          admin: { date: { pickerAppearance: 'dayAndTime' } },
        },
        {
          name: 'end',
          type: 'date',
          admin: { date: { pickerAppearance: 'dayAndTime' } },
          validate: eventOrder,
        },
      ],
    },
    editedSinceUploadField,
  ],
}
