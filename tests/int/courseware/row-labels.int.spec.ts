import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@/payload-types'
import {
  numberedLabel,
  rowLabel,
  SINGULAR,
  type RowLabelKind,
  type RowLabelLookup,
} from '@/courseware/row-label-text'
import { callEndpoint, resetDatabase, testPayload } from './helpers'

const lookup: RowLabelLookup = {
  competencies: {
    c1: { framework: 'USA', edition: '2026-10', sourceId: '9.9.9a', title: 'Example standard' },
  },
  sources: {
    s1: { name: 'Example Order', edition: null },
    s2: { name: 'Example SOP', edition: '2026-03' },
  },
  credentials: { k1: 'S-GC', k2: 'A-GC' },
}

describe('what a row says', () => {
  it('names a mapping by framework, edition, competency ID and title', () => {
    expect(rowLabel('mapping', { competency: 'c1' }, lookup)?.text).toBe(
      'USA 2026-10 · 9.9.9a Example standard',
    )
  })

  it('names a citation by source, place and, when there is one, title', () => {
    expect(rowLabel('citation', { source: 's1', place: '1-2-3' }, lookup)?.text).toBe(
      'Example Order 1-2-3',
    )
    expect(rowLabel('citation', { source: 's2', place: '4-5.b' }, lookup)?.text).toBe(
      'Example SOP 2026-03 4-5.b',
    )
    expect(
      rowLabel('citation', { source: 's1', place: '1-2-3', title: ' Example heading ' }, lookup)
        ?.text,
    ).toBe('Example Order 1-2-3 · Example heading')
    expect(
      rowLabel(
        'citation',
        { source: 's1', place: '1-2-3', title: 'Example heading with more words' },
        lookup,
      )?.text,
    ).toBe('Example Order 1-2-3 · Example heading with more words')
    expect(rowLabel('citation', { source: 's1' }, lookup)?.text).toBe('Example Order')
  })

  it('names points and modules by their own words', () => {
    expect(rowLabel('point', { label: 'Satisfactory' }, null)?.text).toBe('Satisfactory')
    expect(rowLabel('module', { title: 'Ground control' }, null)?.text).toBe('Ground control')
  })

  it('names an outline item by its title, and an untitled one by its number', () => {
    expect(rowLabel('outline-item', { title: ' Reading the chart ' }, null, 2)?.text).toBe(
      'Reading the chart',
    )
    expect(rowLabel('outline-item', { title: ' ' }, null, 2)).toBeNull()
    expect(rowLabel('outline-item', {}, null, 2)).toBeNull()
    expect(numberedLabel('outline-item', 2)).toBe('Outline item 03')
  })

  it('names a resource by its title, and an untitled one by its number', () => {
    expect(rowLabel('resource', { title: ' Airport diagram ' }, null, 0)?.text).toBe(
      'Airport diagram',
    )
    expect(rowLabel('resource', { title: ' ' }, null, 0)).toBeNull()
    expect(numberedLabel('resource', 0)).toBe('Resource 01')
  })

  it('names a prerequisite by its credential codes', () => {
    expect(rowLabel('prerequisite', { anyOf: ['k1', 'k2'] }, lookup)?.text).toBe(
      'Holds one of: S-GC, A-GC',
    )
  })

  it('names a scenario event by number, difficulty, callsign, type and first line', () => {
    expect(
      rowLabel(
        'scenario-event',
        {
          difficulty: 'hard',
          callsign: 'AAL1423',
          aircraftType: 'A321',
          description: '\nAsks for 5000.\nThen 7000.',
        },
        null,
        2,
      )?.text,
    ).toBe('3 · Hard · AAL1423 · A321 · Asks for 5000.')
  })

  it('leaves out the parts of a scenario event that are empty', () => {
    expect(
      rowLabel(
        'scenario-event',
        { difficulty: 'medium', callsign: ' ', aircraftType: '', description: 'TMU ground stop.' },
        null,
        0,
      )?.text,
    ).toBe('1 · Medium · TMU ground stop.')
  })

  it('names a new scenario event by its number and Easy', () => {
    expect(rowLabel('scenario-event', {}, null, 1)?.text).toBe('2 · Easy')
    expect(rowLabel('scenario-event', { difficulty: 'easy' }, null, 0)?.text).toBe('1 · Easy')
  })

  it('says nothing for an empty row or before the lookup arrives', () => {
    expect(rowLabel('mapping', {}, lookup)).toBeNull()
    expect(rowLabel('mapping', { competency: 'c1' }, null)).toBeNull()
    expect(rowLabel('citation', { place: '3-7-2' }, lookup)).toBeNull()
    expect(rowLabel('point', { label: '  ' }, null)).toBeNull()
    expect(rowLabel('module', {}, null)).toBeNull()
    expect(rowLabel('prerequisite', { anyOf: [] }, lookup)).toBeNull()
  })
})

describe('the label of an empty row', () => {
  const arrays: Record<RowLabelKind, [collection: string, field: string]> = {
    mapping: ['tasks', 'mappings'],
    citation: ['tasks', 'citations'],
    point: ['grading-scales', 'points'],
    module: ['course-versions', 'modules'],
    prerequisite: ['courses', 'prerequisites'],
    'scenario-event': ['scenarios', 'events'],
    'outline-item': ['lesson-plans', 'lessonOutline'],
    resource: ['lesson-plans', 'resources'],
  }

  it.each(Object.entries(arrays) as [RowLabelKind, [string, string]][])(
    'matches Payload’s own wording for a %s row, whose array uses the label',
    async (kind, [collection, field]) => {
      const payload = await testPayload()
      // Flattened, so an array laid out inside a row or an unnamed group is found too.
      const config = payload.collections[collection as 'tasks'].config.flattenedFields.find(
        (candidate) => 'name' in candidate && candidate.name === field,
      )
      expect(config?.type).toBe('array')
      const labels = (config as { labels?: { singular?: unknown } }).labels
      expect(labels?.singular).toBe(SINGULAR[kind])
      const rowLabelOf = (config as { admin?: { components?: { RowLabel?: unknown } } }).admin
        ?.components?.RowLabel
      expect(rowLabelOf).toMatchObject({ clientProps: { kind } })
    },
  )
})

describe('GET /courseware/row-labels', () => {
  let payload: Payload
  let author: User

  beforeAll(async () => {
    payload = await testPayload()
  })

  beforeEach(async () => {
    await resetDatabase(payload)
    author = await payload.create({
      collection: 'users',
      data: { email: 'author@example.com', password: 'example-password', cid: '1000001' },
    })
  })

  it('refuses a request with no signed-in user, even with the library token', async () => {
    const { status } = await callEndpoint(payload, '/courseware/row-labels')
    expect(status).toBe(401)
    expect((await callEndpoint(payload, '/courseware/row-labels', { token: null })).status).toBe(
      401,
    )
  })

  it('gives a signed-in user what the labels need', async () => {
    const framework = await payload.create({
      collection: 'frameworks',
      data: { name: 'USA', edition: '2026-10' },
    })
    const competency = await payload.create({
      collection: 'competencies',
      data: { framework: framework.id, sourceId: '9.9.9a', title: 'Example standard' },
    })
    const source = await payload.create({
      collection: 'sources',
      data: { name: 'Example SOP', edition: '2026-03', url: 'https://example.com/sop' },
    })
    const credential = await payload.create({
      collection: 'credentials',
      data: { code: 'X-GC', kind: 'certification', name: 'Example Ground', rank: 1 },
    })
    const { status, body } = await callEndpoint(payload, '/courseware/row-labels', {
      token: null,
      user: author,
    })

    expect(status).toBe(200)
    expect(body.competencies[competency.id]).toEqual({
      framework: 'USA',
      edition: '2026-10',
      sourceId: '9.9.9a',
      title: 'Example standard',
    })
    expect(body.sources[source.id]).toEqual({ name: 'Example SOP', edition: '2026-03' })
    expect(body.credentials[credential.id]).toBe('X-GC')
    expect(body).not.toHaveProperty('tasks')
  })
})
