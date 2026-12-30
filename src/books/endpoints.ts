import type { Endpoint, PayloadRequest } from 'payload'
import { hasBearerToken, unauthorized } from '@/bearer-token'
import { act, jsonBody } from '@/courseware/endpoints'
import { bookStatus, publishBook } from './publishing'
import { BadRead, buildBook, buildBooks, buildPage } from './reads'

const HEADERS = { 'Cache-Control': 'private, no-store' }

/** A read for the library's server alone, which nothing may store; 404 when it builds nothing. */
const libraryRead = (
  path: string,
  build: (req: PayloadRequest) => Promise<object | null>,
): Endpoint => ({
  path: `/library/${path}`,
  method: 'get',
  handler: async (req) => {
    if (!hasBearerToken(req, process.env.LIBRARY_API_TOKEN)) return unauthorized()
    try {
      const body = await build(req)
      return body === null
        ? Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS })
        : Response.json(body, { headers: HEADERS })
    } catch (error) {
      if (!(error instanceof BadRead)) throw error
      return Response.json({ error: error.message }, { status: 400, headers: HEADERS })
    }
  },
})

/**
 * Under `/api/library/`, because `/api/books` is the collection's own REST API and answers every
 * route beneath it. `:slug` is one part of a path, so it never takes the form's routes, which have
 * another after the book's id, whatever the slug is.
 */
export const booksEndpoints: Endpoint[] = [
  libraryRead('books', buildBooks),
  libraryRead('books/:slug', buildBook),
  // By query, because a page's path has parts of its own.
  libraryRead('pages', buildPage),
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
