import type { SanitizedConfig } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'
import config from '@/payload.config'

/**
 * Payload hands `/api/<slug>/*` to a collection before it looks at root endpoints
 * (`handleEndpoints.js` in payload 3.90.2), so a collection slugged `public` would silently take
 * every route under `/api/public/v1/`, one slugged `routing` every route under `/api/routing/`: the
 * guarded reads and the adaptation upload, one slugged `library` every route under `/api/library/`,
 * and one slugged `pilots` the library's reads of airports under `/api/pilots/`. Globals live under
 * `/api/globals/`, so a global may take any of these names.
 */
const RESERVED = {
  public: 'every public read (decision 0005)',
  routing: 'every guarded routing read (decision 0006) and the adaptation upload',
  library:
    "the library's reads of books, and publishing one and its status (payload decision 0008)",
  pilots: 'every pilots read the library makes (decision 0007)',
}

function assertNamespacesFree(config: { collections: { slug: string }[] }) {
  for (const [slug, taken] of Object.entries(RESERVED))
    if (config.collections.some((collection) => collection.slug === slug))
      throw new Error(
        `A collection's slug is \`${slug}\`. Payload routes /api/${slug}/* to that collection ` +
          `before root endpoints, so it would take ${taken}. Give it another slug.`,
      )
}

let built: SanitizedConfig

beforeAll(async () => {
  built = await config
})

const withCollection = (slug: string) => ({
  ...built,
  collections: [...built.collections, { ...built.collections[0], slug }],
})

describe('the /api/public, /api/routing, /api/library and /api/pilots namespaces', () => {
  it('are not taken by any collection', () => {
    expect(() => assertNamespacesFree(built)).not.toThrow()
  })

  it('refuses a collection slugged public, saying why', () => {
    expect(() => assertNamespacesFree(withCollection('public'))).toThrow(
      "A collection's slug is `public`. Payload routes /api/public/* to that collection before " +
        'root endpoints, so it would take every public read (decision 0005). Give it another slug.',
    )
  })

  it('refuses a collection slugged routing, saying why', () => {
    expect(() => assertNamespacesFree(withCollection('routing'))).toThrow(
      "A collection's slug is `routing`. Payload routes /api/routing/* to that collection before " +
        'root endpoints, so it would take every guarded routing read (decision 0006) and the ' +
        'adaptation upload. Give it another slug.',
    )
  })

  it('refuses a collection slugged library, saying why', () => {
    expect(() => assertNamespacesFree(withCollection('library'))).toThrow(
      "A collection's slug is `library`. Payload routes /api/library/* to that collection before " +
        "root endpoints, so it would take the library's reads of books, and publishing one and its " +
        'status (payload decision 0008). Give it another slug.',
    )
  })

  it('refuses a collection slugged pilots, saying why', () => {
    expect(() => assertNamespacesFree(withCollection('pilots'))).toThrow(
      "A collection's slug is `pilots`. Payload routes /api/pilots/* to that collection before " +
        'root endpoints, so it would take every pilots read the library makes (decision 0007). ' +
        'Give it another slug.',
    )
  })

  it('leaves a global named public, routing, library or pilots alone', () => {
    const withGlobals = {
      ...built,
      globals: [
        ...built.globals,
        { ...built.globals[0], slug: 'public' },
        { ...built.globals[0], slug: 'routing' },
        { ...built.globals[0], slug: 'library' },
        { ...built.globals[0], slug: 'pilots' },
      ],
    }
    expect(() => assertNamespacesFree(withGlobals)).not.toThrow()
  })
})
