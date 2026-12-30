import type { Endpoint } from 'payload'
import { act, jsonBody } from '@/courseware/endpoints'
import { bookStatus, publishBook } from './publishing'

/**
 * Under `/api/library/`, because `/api/books` is the collection's own REST API and answers every
 * route beneath it.
 */
export const booksEndpoints: Endpoint[] = [
  // The book form's, for the signed-in person: the library's token opens neither.
  {
    path: '/library/books/:id/publish',
    method: 'post',
    handler: (req) => act(req, 200, async (id) => publishBook(req, id, await jsonBody(req))),
  },
  {
    path: '/library/books/:id/status',
    method: 'get',
    handler: (req) => act(req, 200, (id) => bookStatus(req, id)),
  },
]
