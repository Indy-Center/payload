/**
 * Who may do what with books (payload decision 0008): people with `books:editor` and the CMS admin
 * do everything; an account whose CID a book lists in `editors` reads that book alone. Nobody else
 * reads one.
 */
import type { Access, CollectionConfig, PayloadRequest } from 'payload'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import { recordsNaming } from '@/named-editors'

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
