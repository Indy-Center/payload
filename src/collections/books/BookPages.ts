import type { CollectionConfig, Where } from 'payload'
import { bookPageAccess } from '@/books/access'
import {
  pageBook,
  pageParent,
  pageSavesWait,
  pagesFollowPage,
  refuseDeleteWithPagesBeneath,
  setPath,
} from '@/books/pages'
import { idOf } from '@/courseware/ids'
import { pageDefinition, pageOrderField } from '@/page-collections/definition'
import type { BookPage } from '@/payload-types'

const page = pageDefinition({
  drafts: false,
  slug: {
    among: (saved) => {
      const { book, parent } = saved as Partial<BookPage>
      const bookId = idOf(book)
      const parentId = idOf(parent)
      if (!bookId) return null
      const beside: Where = { parent: parentId ? { equals: parentId } : { exists: false } }
      return { and: [{ book: { equals: bookId } }, beside] }
    },
    taken: 'Another page here already has that slug.',
  },
})

/**
 * The pages of every book (payload decision 0008), nested as deeply as a book needs. They are the
 * working copy: a save is the page, and no reader gets it.
 */
export const BookPages: CollectionConfig = {
  slug: 'book-pages',
  labels: { singular: 'Book page', plural: 'Book pages' },
  ...page.settings,
  admin: {
    ...page.settings.admin,
    defaultColumns: ['title', 'book', 'path', 'updatedAt'],
    group: 'Books',
  },
  access: bookPageAccess,
  hooks: {
    beforeValidate: [pageSavesWait],
    afterChange: [pagesFollowPage],
    beforeDelete: [refuseDeleteWithPagesBeneath],
  },
  fields: [
    {
      name: 'book',
      type: 'relationship',
      relationTo: 'books',
      required: true,
      index: true,
      validate: pageBook,
      admin: { description: 'It can’t change once saved.' },
    },
    {
      name: 'parent',
      type: 'relationship',
      relationTo: 'book-pages',
      index: true,
      validate: pageParent,
      filterOptions: ({ data }) => {
        const book = idOf((data as Partial<BookPage>).book)
        return book ? { book: { equals: book } } : false
      },
      admin: { description: 'The page this one sits under. Left empty, it is at the top level.' },
    },
    ...page.fields,
    pageOrderField(
      'Where the page sits among those with the same parent, lower first, then by title.',
    ),
    {
      name: 'path',
      type: 'text',
      // The slug's check keeps two pages apart; the index also does for two saved together.
      unique: true,
      index: true,
      hooks: { beforeChange: [setPath] },
      admin: {
        readOnly: true,
        description:
          'Where the library shows the page, from its book, the pages above and its slug.',
      },
    },
  ],
}
