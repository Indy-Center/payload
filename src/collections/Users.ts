import type { CollectionConfig } from 'payload'
import { AIRPORTS_EDITOR } from '@/airports/access'
import { BOOKS_EDITOR } from '@/books/access'
import { CMS_ADMIN } from '@/cms-admin'
import { ROLES, trainingAdministratorsField, userAccess } from '@/courseware/access'
import { PARTNERS_EDITOR } from '@/partners/access'
import { ROUTING_EDITOR } from '@/routing/access'
import { artccsProblem, artccsValue } from '@/routing/artcc'

/**
 * The CMS's own accounts. Until the CMS signs in through identity (DEV-219), `cid`, `roles` and
 * `artccs` stand in for what identity will say; only the Training Admin and the CMS admin set them.
 * Course authors are not given accounts until then (decisions 0036, 0037).
 */
export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
  },
  auth: true,
  access: userAccess,
  fields: [
    // Email added by default
    {
      name: 'cid',
      label: 'VATSIM CID',
      type: 'text',
      index: true,
      access: { create: trainingAdministratorsField, update: trainingAdministratorsField },
      admin: {
        className: 'cid',
        description:
          'Matches course authors named on a course, and editors named on an airport or a book.',
      },
    },
    {
      name: 'roles',
      type: 'select',
      hasMany: true,
      options: [
        CMS_ADMIN,
        ...ROLES,
        PARTNERS_EDITOR,
        ROUTING_EDITOR,
        AIRPORTS_EDITOR,
        BOOKS_EDITOR,
      ].map((role) => ({
        label: role,
        value: role,
      })),
      defaultValue: [],
      access: { create: trainingAdministratorsField, update: trainingAdministratorsField },
      admin: {
        description:
          'cms:admin may do everything; training:admin is the Training Admin; training:lead a lead instructor; partners:editor edits the community site’s partners; routing:editor edits the routes of their centers, and with ZID among them aircraft classes and airports; airports:editor edits simulators and what airports tell pilots; books:editor makes books, names their editors and publishes them.',
      },
    },
    {
      name: 'artccs',
      label: 'Centers',
      type: 'text',
      hasMany: true,
      hooks: { beforeValidate: [({ value }) => artccsValue(value)] },
      validate: (value: unknown) => artccsProblem(value as string[] | null | undefined),
      access: { create: trainingAdministratorsField, update: trainingAdministratorsField },
      admin: {
        description:
          'The centers whose ADAR routes and ADRs a routing:editor keeps, each by its id, such as ZID. ZID’s editors also keep what every center shares: aircraft classes, airports and the national files.',
      },
    },
  ],
}
