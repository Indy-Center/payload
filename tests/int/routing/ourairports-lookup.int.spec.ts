import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { FETCH_FAILED_MESSAGE } from '@/routing/adaptation/form'
import { csvRecords, OURAIRPORTS_URL } from '@/routing/adaptation/ourairports'
import { airportCode } from '@/routing/airport'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { listOf, stubFailure, stubList } from './ourairports'

/**
 * The OurAirports lookup, after an upload of Airport.xml and on its own. `fetch` is replaced by a
 * made-up list in every test: nothing here reaches the network.
 */

let payload: Payload
let editor: User
let noRole: User

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

beforeAll(async () => {
  payload = await testPayload()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function account(
  email: string,
  roles: User['roles'] = [],
  artccs: string[] = [],
): Promise<User> {
  return payload.create({
    collection: 'users',
    data: { email, password: 'example-password', roles, artccs },
  })
}

beforeEach(async () => {
  await resetDatabase(payload)
  editor = await account('editor@example.com', ['routing:editor'], ['ZID'])
  noRole = await account('nobody@example.com')
})

async function post(endpoint: string, user: User | null, file?: string) {
  const formData = new FormData()
  if (file) {
    const text = await readFile(path.join(fixtures, file), 'utf8')
    formData.append('Airport.xml', new File([text], 'Airport.xml', { type: 'text/xml' }))
  }
  return callEndpoint(payload, endpoint, {
    method: 'post',
    token: null,
    user: user ?? undefined,
    formData,
  })
}
const upload = (file = 'airport-first.xml') => post('/routing/adaptation-upload', editor, file)
const check = (file = 'airport-first.xml') => post('/routing/adaptation-upload/check', editor, file)
const fill = (user: User | null = editor) => post('/routing/airports/fill-details', user)

async function airportNamed(code: string) {
  const { docs } = await payload.find({ collection: 'airports', where: { code: { equals: code } } })
  return docs[0]!
}
const allAirports = async () =>
  (await payload.find({ collection: 'airports', pagination: false, depth: 0 })).docs

describe('reading the list', () => {
  const read = async (chunks: string[]) => {
    const records: string[][] = []
    for await (const record of csvRecords(
      (async function* () {
        yield* chunks
      })(),
    ))
      records.push(record)
    return records
  }

  it('keeps commas, doubled quotes and line breaks inside quoted fields', async () => {
    expect(await read(['a,"b, c","say ""hi""","two\nlines",\r\n', 'x,,y\n'])).toEqual([
      ['a', 'b, c', 'say "hi"', 'two\nlines', ''],
      ['x', '', 'y'],
    ])
  })

  it('reads a doubled quote and a last line however the text is split', async () => {
    const text = 'a,"say ""hi"""\nlast,"end"'
    for (let cut = 1; cut < text.length; cut++) {
      expect(await read([text.slice(0, cut), text.slice(cut)])).toEqual([
        ['a', 'say "hi"'],
        ['last', 'end'],
      ])
    }
  })
})

describe('the lookup after an upload', () => {
  it('fills name, state, IATA and the missing identifier, matching I69 through its local code', async () => {
    stubList()

    const uploaded = await upload()

    expect(uploaded.status).toBe(200)
    // The list names three of the file's six airports.
    expect(uploaded.body.details).toEqual({ fetched: true, filled: 3, missingName: 3, skipped: [] })
    expect(fetch).toHaveBeenCalledWith(OURAIRPORTS_URL, {
      signal: expect.any(AbortSignal),
    })
    expect(await airportNamed('KCMH')).toMatchObject({
      name: 'Made-Up Columbus, International',
      state: 'OH',
      iata: 'CMH',
      icao: 'KCMH',
      faa: 'CMH',
    })
    // The closed KIND row is passed over for the open one.
    expect(await airportNamed('KIND')).toMatchObject({ name: 'Made-Up Indianapolis', iata: 'IND' })
    // I69 had only an FAA identifier: it gets its ICAO one, and its stored code follows.
    const clermont = await airportNamed('KI69')
    expect(clermont).toMatchObject({
      name: 'Made-Up "Clermont" Field',
      faa: 'I69',
      icao: 'KI69',
      state: 'OH',
      iata: null,
    })
    for (const airport of await allAirports()) expect(airport.code).toBe(airportCode(airport))
  })

  it('leaves a hand-entered name, and every other filled detail, alone', async () => {
    stubList(listOf([]))
    await upload()
    const kind = await airportNamed('KIND')
    await payload.update({
      collection: 'airports',
      id: kind.id,
      data: { name: 'Hand Entered', state: 'ZZ' },
    })

    stubList()
    const answer = await fill()

    expect(answer.status).toBe(200)
    expect(await airportNamed('KIND')).toMatchObject({
      name: 'Hand Entered',
      state: 'ZZ',
      iata: 'IND',
      faa: 'IND',
    })
  })

  it('fills an empty city, which a routing editor may not write by hand, and keeps a filled one', async () => {
    const full = { name: 'Example Field', state: 'ZZ' }
    for (const data of [
      { ...full, icao: 'KXAA', faa: 'XAA', iata: 'XAA' },
      { ...full, icao: 'KXBB', faa: 'XBB', iata: 'XBB', city: 'Typed by Hand' },
      { ...full, icao: 'KXCC', faa: 'XCC', iata: 'XCC' },
    ]) {
      await payload.create({ collection: 'airports', data })
    }
    stubList(
      listOf([
        { ident: 'KXAA', icao: 'KXAA', city: ' Made-Up City, East ' },
        { ident: 'KXBB', icao: 'KXBB', city: 'Another City' },
        { ident: 'KXCC', icao: 'KXCC' },
      ]),
    )

    // KXAA lacks only its city, KXBB nothing, and the list has none for KXCC.
    expect((await fill()).body).toEqual({ fetched: true, filled: 1, missingName: 0, skipped: [] })
    expect(await airportNamed('KXAA')).toMatchObject({
      city: 'Made-Up City, East',
      editedSinceUpload: false,
    })
    expect((await airportNamed('KXBB')).city).toBe('Typed by Hand')
    expect((await airportNamed('KXCC')).city).toBeNull()
  })

  describe('a city saved while the fill runs', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    const list = listOf([
      { ident: 'KXAA', icao: 'KXAA', name: 'Listed Field', city: 'Listed City' },
      { ident: 'KXBB', icao: 'KXBB', city: 'Listed Town' },
    ])
    const lacking = (code: string, data: { city?: string; name?: string } = {}) =>
      payload.create({
        collection: 'airports',
        data: { name: 'Example Field', state: 'ZZ', icao: `K${code}`, faa: code, ...data },
      })
    const typeCity = (id: string) =>
      payload.update({ collection: 'airports', id, data: { city: 'Typed by Hand' } })

    /** Answers the list only after `meanwhile`: the fill has read the airports by then. */
    const stubListAfter = (meanwhile: () => Promise<unknown>) =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          await meanwhile()
          return new Response(list)
        }),
      )

    it('stays when saved as the list is fetched, and the airport is not counted', async () => {
      const typed = await lacking('XAA')
      await lacking('XBB', { city: '' })
      stubListAfter(() => typeCity(typed.id))

      expect((await fill()).body).toEqual({ fetched: true, filled: 1, missingName: 0, skipped: [] })
      expect((await airportNamed('KXAA')).city).toBe('Typed by Hand')
      expect((await airportNamed('KXBB')).city).toBe('Listed Town')
    })

    it('stays while the rest of that airport is still filled', async () => {
      const typed = await lacking('XAA', { name: '' })
      stubListAfter(() => typeCity(typed.id))

      expect((await fill()).body).toMatchObject({ filled: 1, missingName: 0 })
      expect(await airportNamed('KXAA')).toMatchObject({
        name: 'Listed Field',
        city: 'Typed by Hand',
      })
    })

    it('stays when saved as the airport is being written', async () => {
      const typed = await lacking('XAA')
      stubList(list)
      const update = payload.update.bind(payload)
      let saved: Promise<unknown> | undefined
      vi.spyOn(payload, 'update').mockImplementationOnce((async (args: never) => {
        saved = update({
          collection: 'airports',
          id: typed.id,
          data: { city: 'Typed by Hand' },
        })
        // The save gets every chance to land first; it has to wait for the fill.
        await Promise.race([saved, new Promise((resolve) => setTimeout(resolve, 1000))])
        return update(args)
      }) as never)

      await fill()
      await saved

      expect(saved).toBeDefined()
      expect((await airportNamed('KXAA')).city).toBe('Typed by Hand')
    })
  })

  it('writes nothing in a check and does not fetch', async () => {
    stubList()

    const checked = await check()

    expect(checked.status).toBe(200)
    expect(checked.body.details).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    expect(await allAirports()).toEqual([])
    const global = await payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
    expect(global.airport?.uploadedAt ?? null).toBeNull()
  })

  it.each(['rejects', 'status'] as const)(
    'a failed fetch (%s) still writes the airports and says so in the report',
    async (how) => {
      stubFailure(how)

      const uploaded = await upload()

      expect(uploaded.status).toBe(200)
      expect(uploaded.body.details).toEqual({
        fetched: false,
        message: 'Airport details could not be fetched. Use Fill missing details to try again.',
        filled: 0,
        missingName: 6,
        skipped: [],
      })
      expect(FETCH_FAILED_MESSAGE).toBe(uploaded.body.details.message)
      expect((await allAirports()).length).toBe(6)
    },
  )

  it('skips an IATA code another airport already holds, and lists it', async () => {
    stubList(listOf([]))
    await upload()
    await payload.update({
      collection: 'airports',
      id: (await airportNamed('KDAY')).id,
      data: { iata: 'CMH' },
    })

    stubList()
    const answer = await fill()

    expect(answer.body).toEqual({
      fetched: true,
      filled: 3,
      missingName: 3,
      skipped: ['KCMH: IATA CMH is already held by KDAY'],
    })
    // The rest of KCMH is still filled.
    expect(await airportNamed('KCMH')).toMatchObject({
      name: 'Made-Up Columbus, International',
      iata: null,
    })
  })
})

describe('a lookup that fails after the upload has committed', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const failures = [
    [
      'reading the airports',
      () => {
        const find = payload.find.bind(payload)
        // The lookup is the one read that selects `iata`; the upload's own reads don't.
        vi.spyOn(payload, 'find').mockImplementation(((args: { select?: { iata?: boolean } }) => {
          if (args.select?.iata) throw new Error('The database went away.')
          return find(args as never)
        }) as never)
      },
    ],
    [
      'writing an airport',
      () => {
        vi.spyOn(payload, 'update').mockRejectedValue(new Error('The database went away.'))
      },
    ],
  ] as const

  it.each(failures)(
    'is logged and reported as a failed fetch, not an error, when %s',
    async (_, breakLookup) => {
      stubList(listOf([{ ident: 'KCMH', name: 'Made-Up Columbus', icao: 'KCMH' }]))
      breakLookup()
      const logged = vi.spyOn(payload.logger, 'error').mockImplementation(() => undefined)

      const answer = await upload()

      expect(answer.status).toBe(200)
      expect(answer.body.details).toMatchObject({
        fetched: false,
        message: FETCH_FAILED_MESSAGE,
        filled: 0,
        skipped: [],
      })
      expect(answer.body.files.airport.records.added).toBe(6)
      expect(logged).toHaveBeenCalledTimes(1)
      vi.restoreAllMocks()
      expect(await allAirports()).toHaveLength(6)
    },
  )
})

describe('the lookup leaves the edited mark as it was', () => {
  it.each([true, false])('when it is %s', async (edited) => {
    stubList(listOf([]))
    await upload()
    const kcmh = await airportNamed('KCMH')
    if (edited) {
      await payload.update({ collection: 'airports', id: kcmh.id, data: { latitude: 10 } })
    }
    expect((await airportNamed('KCMH')).editedSinceUpload).toBe(edited)

    stubList()
    await fill()

    expect(await airportNamed('KCMH')).toMatchObject({ name: 'Made-Up Columbus, International' })
    expect((await airportNamed('KCMH')).editedSinceUpload).toBe(edited)
  })

  it('and a lookup that fills a missing ICAO identifier does not set it', async () => {
    stubList(listOf([]))
    await upload()
    const clermont = await airportNamed('I69')
    expect(clermont.editedSinceUpload).toBe(false)

    stubList()
    await fill()

    expect(await airportNamed('KI69')).toMatchObject({ icao: 'KI69', editedSinceUpload: false })
  })
})

describe('Fill missing details', () => {
  it('reports how many airports it filled and how many still lack a name', async () => {
    stubList(listOf([]))
    await upload()

    stubList(listOf([{ ident: 'KCMH', name: 'Made-Up Columbus', icao: 'KCMH' }]))
    const answer = await fill()

    expect(answer.status).toBe(200)
    expect(answer.body).toEqual({ fetched: true, filled: 1, missingName: 5, skipped: [] })
  })

  it('answers with the failure message when the list cannot be fetched', async () => {
    stubList(listOf([]))
    await upload()

    stubFailure('rejects')
    const answer = await fill()

    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({ fetched: false, message: FETCH_FAILED_MESSAGE })
  })

  it('is refused for a user with no role, and for nobody signed in, without fetching', async () => {
    stubList()

    const refused = await fill(noRole)
    const anonymous = await fill(null)

    for (const answer of [refused, anonymous]) {
      expect(answer.status).toBe(403)
      expect(answer.body).toEqual({
        errors: [{ message: 'Only a routing editor may upload adaptation data.' }],
      })
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})
