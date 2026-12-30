import type {
  CollectionConfig,
  NumberFieldSingleValidation,
  TextFieldSingleValidation,
} from 'payload'
import { number, text } from 'payload/shared'
import { simulatorAccess } from '@/airports/access'
import { hideRetiredUnlessAsked } from '@/courseware/retired'
import { isWhole, WHOLE_NUMBER_MESSAGE } from '@/routing/route'

/** Other systems store a simulator by its slug, so it keeps the one it was first saved with. */
const slug: TextFieldSingleValidation = (value, options) => {
  const valid = text(value, options)
  if (valid !== true) return valid
  const { operation, previousValue } = options
  if (operation === 'update' && previousValue && value !== previousValue)
    return "A simulator's slug can't change: other systems store it."
  return /^[a-z0-9-]+$/.test(value ?? '')
    ? true
    : 'Use lower-case letters, digits and hyphens, such as msfs-2024.'
}

const order: NumberFieldSingleValidation = (value, options) => {
  const valid = number(value, options)
  if (valid !== true) return valid
  return value == null || isWhole(value) ? true : WHOLE_NUMBER_MESSAGE
}

/**
 * The flight simulators Indy Center has content for (payload decision 0007), which other content
 * picks from: a collection, so it can be shown or filtered by simulator.
 */
export const Simulators: CollectionConfig = {
  slug: 'simulators',
  labels: { singular: 'Simulator', plural: 'Simulators' },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'shortName', 'slug', 'retired'],
    group: 'Airports',
    baseFilter: hideRetiredUnlessAsked,
  },
  defaultSort: ['order', 'name'],
  access: simulatorAccess,
  fields: [
    { name: 'name', type: 'text', required: true, unique: true, index: true },
    { name: 'shortName', label: 'Short name', type: 'text', required: true },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      validate: slug,
      admin: {
        description: 'Lower-case letters, digits and hyphens. It can’t change once saved.',
      },
    },
    {
      name: 'order',
      type: 'number',
      required: true,
      defaultValue: 0,
      validate: order,
      admin: { description: 'Lower comes first.' },
    },
    {
      name: 'retired',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      admin: {
        position: 'sidebar',
        description:
          'Retired simulators stay where they are named but aren’t offered for new picks.',
      },
    },
  ],
}
