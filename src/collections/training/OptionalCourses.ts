import type {
  CollectionBeforeChangeHook,
  CollectionConfig,
  FilterOptions,
  RelationshipFieldValidation,
} from 'payload'
import { relationship } from 'payload/shared'
import { httpsAddress } from '@/courseware/https-link'
import { trainingAdministratorsOnly } from '@/training/access'

const certificationsOnly: FilterOptions = { kind: { equals: 'certification' } }

const certification: RelationshipFieldValidation = async (value, options) => {
  // The admin form runs validators in the browser, where there is no database to ask; the
  // server checks again on save.
  if (typeof value === 'string' && options.req?.payload) {
    const credential = await options.req.payload.findByID({
      collection: 'credentials',
      id: value,
      depth: 0,
      disableErrors: true,
      req: options.req,
    })
    if (credential?.kind === 'endorsement') return 'Choose a certification, not an endorsement.'
  }
  return relationship(value, options)
}

/**
 * The database empties `minimum` when its credential is deleted, which would open the course to
 * everyone. `minimumSet` remembers that one was chosen, until a person clears one that is there.
 */
const rememberMinimum: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  if (data.minimum) return { ...data, minimumSet: true }
  if (data.minimum === null && originalDoc?.minimum) return { ...data, minimumSet: false }
  return data
}

/**
 * The courses on offer beside a certification, which training-tools lists on its `/` page as "Extra
 * courses". Only the Training Admin and the CMS admin see or edit them; training-tools reads them
 * through `GET /api/training/optional-courses`.
 */
export const OptionalCourses: CollectionConfig = {
  slug: 'optional-courses',
  labels: { singular: 'Optional course', plural: 'Optional courses' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'minimum', 'url'],
    group: 'Training',
  },
  defaultSort: 'title',
  access: {
    read: trainingAdministratorsOnly,
    create: trainingAdministratorsOnly,
    update: trainingAdministratorsOnly,
    delete: trainingAdministratorsOnly,
  },
  hooks: { beforeChange: [rememberMinimum] },
  fields: [
    { name: 'title', type: 'text', required: true },
    // Plain text: training-tools draws it as text, never as HTML.
    { name: 'description', type: 'textarea' },
    { name: 'url', label: 'URL', type: 'text', required: true, validate: httpsAddress },
    {
      name: 'minimum',
      label: 'Minimum certification',
      type: 'relationship',
      relationTo: 'credentials',
      filterOptions: certificationsOnly,
      validate: certification,
      admin: { description: 'Empty means anyone on the roster.' },
    },
    { name: 'minimumSet', type: 'checkbox', defaultValue: false, admin: { hidden: true } },
  ],
}
