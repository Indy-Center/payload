import type { CollectionConfig } from 'payload'
import { bookAccess } from '@/books/access'
import { bookAddress } from '@/books/address'
import { pagesFollowBook, refuseDeleteWithPages } from '@/books/pages'
import { refuseDeletePublished } from '@/books/publishing'
import { cidsOnly } from '@/named-editors'
import { slugField, summaryField } from '@/page-collections/definition'

/**
 * A handbook, a policy or a guide (payload decision 0008): a title and an address for pages that
 * are published together, as a revision (`BookRevisions.ts`). Readers get the
 * newest revision; only the audience and Withdrawn act on them as soon as they are saved.
 */
export const Books: CollectionConfig = {
  slug: 'books',
  labels: { singular: 'Book', plural: 'Books' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'category', 'audience', 'updatedAt'],
    group: 'Books',
  },
  access: bookAccess,
  hooks: {
    // Published first: for such a book, deleting its pages wouldn't help.
    beforeDelete: [refuseDeletePublished, refuseDeleteWithPages],
    afterChange: [pagesFollowBook],
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      ...slugField(
        {
          drafts: false,
          slug: { among: () => ({}), taken: 'Another book already has that slug.' },
        },
        'Lower-case letters, digits and hyphens. Left empty on a new book, it is made from the title.',
      ),
      // Of two books saved at the same moment, the check above can miss one; the index doesn't.
      unique: true,
      index: true,
    },
    {
      name: 'category',
      type: 'select',
      required: true,
      options: [
        { label: 'Policy', value: 'policy' },
        { label: 'Handbook', value: 'handbook' },
        { label: 'Staff handbook', value: 'staff-handbook' },
        { label: 'User guide', value: 'guide' },
      ],
    },
    {
      name: 'path',
      label: 'Address',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      validate: bookAddress,
      admin: {
        description: 'Where the library shows this book. To keep a wiki address, type it here.',
      },
    },
    {
      name: 'audience',
      type: 'select',
      required: true,
      defaultValue: 'staff',
      options: [
        { label: 'Everyone', value: 'everyone' },
        { label: 'Staff only', value: 'staff' },
      ],
      admin: { description: 'The library shows a staff-only book to staff alone.' },
    },
    summaryField(),
    {
      name: 'editors',
      label: 'Editors (VATSIM CIDs)',
      type: 'text',
      hasMany: true,
      validate: cidsOnly,
      admin: {
        description: "These people may edit this book's pages. A books editor publishes.",
      },
    },
    {
      // Whoever reads a book may also add to its pages, so everyone with the form sees this.
      name: 'pages',
      type: 'ui',
      admin: {
        components: { Field: '/components/admin/books/BookPageTree#BookPageTree' },
        // A new book has none to show, and no id to give one.
        condition: (_data, _siblings, { operation }) => operation === 'update',
        disableListColumn: true,
      },
    },
    {
      // Its status and revisions, for everyone with the form; the button is a books editor's.
      name: 'publishing',
      type: 'ui',
      admin: {
        components: { Field: '/components/admin/books/BookPublishing#BookPublishing' },
        // Only a saved book can be published.
        condition: (_data, _siblings, { operation }) => operation === 'update',
        disableListColumn: true,
      },
    },
    {
      name: 'withdrawn',
      type: 'checkbox',
      defaultValue: false,
      admin: {
        position: 'sidebar',
        description: 'A withdrawn book is no longer served to the library.',
      },
    },
  ],
}
