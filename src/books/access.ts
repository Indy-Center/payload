/**
 * Who may do what with books and their pages (payload decision 0008): people with `books:editor`
 * and the CMS admin do everything; an account whose CID a book lists in `editors` reads that book
 * and changes none of it, and reads, makes, changes and deletes its pages. Nobody else reads either.
 */
import type { Access, CollectionConfig, PayloadRequest, Where } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { idOf } from '@/courseware/ids'
import { idsNaming, recordsNaming } from '@/named-editors'
import type { BookPage } from '@/payload-types'

export const BOOKS_EDITOR = 'books:editor'

const isBooksEditor = (req: PayloadRequest) => mayActAs(req.user as RoleHolder, BOOKS_EDITOR)

const booksEditorsOnly: Access = ({ req }) => isBooksEditor(req)

export const bookAccess: CollectionConfig['access'] = {
  // Refused when no book names them, so that the admin offers them no empty list.
  read: ({ req }) => isBooksEditor(req) || recordsNaming(req, 'books'),
  create: booksEditorsOnly,
  update: booksEditorsOnly,
  delete: booksEditorsOnly,
}

/** Books editors on every page; anyone else on the pages of the books that list their CID. */
const editorsOrNamedOnPages: Access = async ({ req }) => {
  if (isBooksEditor(req)) return true
  const ids = await idsNaming(req, 'books')
  if (ids.length === 0) return false
  const theirs: Where = { book: { in: ids } }
  return theirs
}

/** A page's book can't change (its own check), so an update needs no look at where it goes. */
export const bookPageAccess: CollectionConfig['access'] = {
  read: editorsOrNamedOnPages,
  create: async ({ req, data }) => {
    if (isBooksEditor(req)) return true
    const ids = await idsNaming(req, 'books')
    // With no book yet, whether they may make any page: the admin asks, to offer "Create new". A
    // save without one is refused by the field.
    const book = idOf((data as Partial<BookPage> | undefined)?.book)
    return book ? ids.includes(book) : ids.length > 0
  },
  update: editorsOrNamedOnPages,
  delete: editorsOrNamedOnPages,
}
