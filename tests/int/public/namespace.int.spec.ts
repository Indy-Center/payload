import type { SanitizedConfig } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'
import config from '@/payload.config'

/**
 * Payload hands `/api/<slug>/*` to a collection before it looks at root endpoints
 * (`handleEndpoints.js` in payload 3.90.2), so a collection slugged `public` would silently take
 * every route under `/api/public/v1/`, and one slugged `routing` every route under
 * `/api/routing/`: the guarded reads and the adaptation upload. Globals live under
 * `/api/globals/`, so a global may take either name.
 */
const RESERVED = {
  public: 'every public read (decision 0005)',
  routing: 'every guarded routing read (decision 0006) and the adaptation upload',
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

describe('the /api/public and /api/routing namespaces', () => {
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

  it('leaves a global named public or routing alone', () => {
    const withGlobals = {
      ...built,
      globals: [
        ...built.globals,
        { ...built.globals[0], slug: 'public' },
        { ...built.globals[0], slug: 'routing' },
      ],
    }
    expect(() => assertNamespacesFree(withGlobals)).not.toThrow()
  })
})
