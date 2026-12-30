import type { CollectionConfig } from 'payload'
import { bookRevisionAccess } from '@/books/access'

/**
 * Every publication of every book (payload decision 0008). Publishing a book writes one, below
 * access (`publishBook`), and nothing changes or deletes it after.
 */
export const BookRevisions: CollectionConfig = {
  slug: 'book-revisions',
  labels: { singular: 'Revision', plural: 'Revisions' },
  admin: {
    useAsTitle: 'number',
    defaultColumns: ['number', 'book', 'publishedAt', 'approvedBy'],
    // Out of the nav: a book's revisions are opened from its form.
    group: false,
  },
  access: bookRevisionAccess,
  // Two revisions of one book never share a number.
  indexes: [{ fields: ['book', 'number'], unique: true }],
  fields: [
    { name: 'book', type: 'relationship', relationTo: 'books', required: true, index: true },
    { name: 'number', type: 'number', required: true },
    { name: 'publishedAt', label: 'Published', type: 'date', required: true },
    // Not required: it empties when the account is deleted.
    { name: 'publishedBy', type: 'relationship', relationTo: 'users' },
    { name: 'approvedBy', type: 'text', maxLength: 200 },
    { name: 'note', label: 'What changed', type: 'textarea', maxLength: 500 },
    // Its shape is `RevisionDocument`, in `src/books/revision-document.ts`.
    { name: 'document', type: 'json', required: true },
  ],
}
