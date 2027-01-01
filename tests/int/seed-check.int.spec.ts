import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { aircraftOf } from '@/atctrainer/aircraft'
import { openAdaptationUpload } from '@/routing/adaptation/screen'
import { PASSWORD, seedCheck } from '../../scripts/seed-check'
import { callEndpoint, resetDatabase, testPayload } from './courseware/helpers'

let payload: Payload

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
})

describe('the browser-check seed', () => {
  it('fills an empty database, readable by a signed-in account', async () => {
    const { records, accounts } = await seedCheck(payload)
    expect(accounts.map((account) => account.email)).toEqual([
      'admin@example.test',
      'lead@example.test',
      'training@example.test',
      'author@example.test',
      'routing@example.test',
      'routing-zyy@example.test',
      'routing-both@example.test',
      'routing-none@example.test',
      'airports@example.test',
      'named-editor@example.test',
      'books@example.test',
      'book-editor@example.test',
    ])

    const { user } = await payload.login({
      collection: 'users',
      data: { email: 'lead@example.test', password: PASSWORD },
    })
    const count = async (collection: Parameters<Payload['count']>[0]['collection']) =>
      (await payload.count({ collection, user, overrideAccess: false })).totalDocs

    expect(await count('credentials')).toBe(8)
    expect(await count('frameworks')).toBe(2)
    expect(await count('competencies')).toBe(6)
    expect(await count('sources')).toBe(2)
    expect(await count('tasks')).toBe(22)
    expect(await count('grading-scales')).toBe(2)
    expect(await count('courses')).toBe(2)
    expect(await count('course-versions')).toBe(3)
    expect(await count('lesson-plans')).toBe(9)
    expect(await count('scenarios')).toBe(4)
    expect(await count('positions')).toBe(7)

    const edition = (n: number) =>
      payload.findByID({
        collection: 'course-versions',
        id: records['course-versions'][`X-GC edition ${n}`].id,
        user,
        overrideAccess: false,
      })
    const [older, live, draft] = [await edition(1), await edition(2), await edition(3)]
    expect([older.status, older.number]).toEqual(['published', 1])
    expect([live.status, live.number]).toEqual(['published', 2])
    expect([draft.status, draft.number]).toEqual(['draft', 3])
    const course = await payload.findByID({
      collection: 'courses',
      id: records.courses['X-GC'].id,
      depth: 0,
      user,
      overrideAccess: false,
    })
    expect(course.currentVersion).toBe(live.id)

    // X-GC's scale has a number on every point; the other has none yet.
    const numbers = async (key: string) =>
      (
        await payload.findByID({
          collection: 'grading-scales',
          id: records['grading-scales'][key].id,
          user,
          overrideAccess: false,
        })
      ).points.map((point) => point.number ?? null)
    expect(await numbers('three-point')).toEqual([1, 2, 3])
    expect(await numbers('unnumbered')).toEqual([null, null, null])

    // Places: the draft's X-GC-5 is an exam with none, the live X-GC-3 predates them.
    const places = async (key: string) =>
      (
        await payload.findByID({
          collection: 'lesson-plans',
          id: records['lesson-plans'][key].id,
          depth: 0,
          user,
          overrideAccess: false,
        })
      ).locations ?? []
    expect(await places('X-GC-1')).toEqual(['classroom', 'live', 'sweatbox'])
    expect(await places('X-GC-3')).toEqual([])
    expect(await places('X-GC-2 (edition 3)')).toEqual(['live'])
    expect(await places('X-GC-5 (edition 3)')).toEqual([])
    expect(records.positions.IND_83_CTR.url).toContain('/admin/collections/positions/')
    const shortName = async (callsign: string) =>
      (
        await payload.findByID({
          collection: 'positions',
          id: records.positions[callsign].id,
          user,
          overrideAccess: false,
        })
      ).shortName
    // vNAS's, a CMS admin's override, and a generated one.
    expect(await shortName('IND_83_CTR')).toBe('FLM 83')
    expect(await shortName('SDF_D_APP')).toBe('SDF DR')
    expect(await shortName('SDF_E_TWR')).toBe('SDF LC E')
    // A routing editor reads the airports, one of them with only an FAA identifier.
    const { user: routing } = await payload.login({
      collection: 'users',
      data: { email: 'routing@example.test', password: PASSWORD },
    })
    const airports = await payload.find({
      collection: 'airports',
      user: routing,
      overrideAccess: false,
    })
    expect(airports.docs.map((airport) => airport.code).sort()).toEqual(['KXAA', 'XB1'])
    // ...and the five aircraft classes, one with a long list of types.
    const classes = await payload.find({
      collection: 'aircraft-classes',
      user: routing,
      overrideAccess: false,
      pagination: false,
    })
    expect(classes.docs.map((one) => one.code).sort()).toEqual([
      'XENG',
      'XJET',
      'XNONE',
      'XPIS',
      'XZYY',
    ])
    expect(Math.max(...classes.docs.map((one) => one.types?.length ?? 0))).toBeGreaterThan(100)
    const classNamed = (code: string) => classes.docs.find((one) => one.code === code)
    expect(classNamed('XENG')).toMatchObject({ engineTypes: ['T'], defined: true })
    expect(classNamed('XNONE')).toMatchObject({ facility: 'ZYY', defined: false })
    // Two criteria of one id to tell apart in the picker, and one no file defines.
    const criteria = await payload.find({
      collection: 'nav-criteria',
      sort: 'title',
      user: routing,
      overrideAccess: false,
    })
    expect(criteria.docs.map((one) => [one.title, one.defined])).toEqual([
      ['ZID TST-DEPART', true],
      ['ZID TST-RETIRED', true],
      ['ZYY TST-DEPART', true],
      ['ZYY TST-NOWHERE', false],
    ])
    // A route and an ADR that exclude a class, and a silent route.
    const as = { depth: 0, user: routing, overrideAccess: false } as const
    const route = (key: string) =>
      payload.findByID({ collection: 'adars', id: records.adars[key].id, ...as })
    const excluding = { excludedAircraftClasses: [records['aircraft-classes'].XENG.id] }
    expect(await route('excludes')).toMatchObject({ source: 'manual', ...excluding })
    expect(await route('silent')).toMatchObject({
      routeString: null,
      silentRouteString: '..SSSSS..TTTTT.',
    })
    const adr = { collection: 'adrs', id: records.adrs.excludes.id } as const
    expect(await payload.findByID({ ...adr, ...as })).toMatchObject({
      ...excluding,
      crossingLines: [{ classCriteria: [{ excluded: false }, { code: 'XENG', excluded: true }] }],
    })

    // Optional courses: the Training Admin's, one for anyone and two for a certification.
    const { user: trainingAdmin } = await payload.login({
      collection: 'users',
      data: { email: 'admin@example.test', password: PASSWORD },
    })
    const optional = await payload.find({
      collection: 'optional-courses',
      depth: 1,
      sort: 'title',
      user: trainingAdmin,
      overrideAccess: false,
    })
    expect(
      optional.docs.map((one) =>
        typeof one.minimum === 'object' ? (one.minimum?.code ?? null) : one.minimum,
      ),
    ).toEqual(['A-GC', 'E-RC', null])

    // An airports editor reads the four simulators and a retired one.
    const { user: airportsEditor } = await payload.login({
      collection: 'users',
      data: { email: 'airports@example.test', password: PASSWORD },
    })
    const simulators = await payload.find({
      collection: 'simulators',
      user: airportsEditor,
      overrideAccess: false,
    })
    expect(simulators.docs.map((one) => [one.slug, one.retired])).toEqual([
      ['msfs-2024', false],
      ['msfs-2020', false],
      ['x-plane-12', false],
      ['x-plane-11', false],
      ['efs-9', true],
    ])

    // KXAA's named editor, who has no role, reads it alone, with everything pilots are told.
    const { user: named } = await payload.login({
      collection: 'users',
      data: { email: 'named-editor@example.test', password: PASSWORD },
    })
    const { docs: theirs } = await payload.find({
      collection: 'airports',
      depth: 1,
      user: named,
      overrideAccess: false,
    })
    expect(theirs.map((airport) => airport.id)).toEqual([records.airports.KXAA.id])
    const [filled] = theirs
    // The first bundle's switch-on takes ZID's airports only.
    expect(filled).toMatchObject({ artcc: 'ZID', showToPilots: true, editedSinceUpload: false })
    expect(filled.city).toBeTruthy()
    expect(filled.description).toBeTruthy()
    expect(JSON.stringify(filled.history)).toContain('"url":"https://')
    expect(filled.images).toHaveLength(2)
    for (const { image, caption, credit } of filled.images!) {
      expect(image).toMatchObject({ mimeType: 'image/svg+xml' })
      expect(caption && credit).toBeTruthy()
    }
    expect(filled.parking!.map((area) => area.rows!.map((row) => row.airlines))).toEqual([
      [['EXA', 'EXB'], ['EXC']],
      [[]],
    ])
    expect(filled.scenery!.map(({ by, simulators }) => [by, simulators.length])).toEqual([
      ['developer', 2],
      ['none', 1],
    ])

    // They read its three pages: one published, one with a newer draft, one only a draft.
    const pages = records['airport-pages']
    const statuses = async (draft: boolean) => {
      const { docs } = await payload.find({
        collection: 'airport-pages',
        sort: 'order',
        draft,
        depth: 0,
        user: named,
        overrideAccess: false,
      })
      return docs.map(({ id, _status }) => [id, _status])
    }
    expect(await statuses(false)).toEqual([
      [pages.published.id, 'published'],
      [pages['published with a newer draft'].id, 'published'],
      [pages.draft.id, 'draft'],
    ])
    expect(await statuses(true)).toEqual([
      [pages.published.id, 'published'],
      [pages['published with a newer draft'].id, 'draft'],
      [pages.draft.id, 'draft'],
    ])
    // The history links to one of them, which links to another.
    const { body } = await payload.findByID({
      collection: 'airport-pages',
      id: pages.published.id,
      depth: 0,
    })
    const inHistory = await payload.findByID({
      collection: 'airports',
      id: records.airports.KXAA.id,
      depth: 0,
    })
    const linkTo = (id: string) => `"doc":{"value":"${id}","relationTo":"airport-pages"}`
    expect(JSON.stringify(inHistory.history)).toContain(linkTo(pages.published.id))
    expect(JSON.stringify(body)).toContain(linkTo(pages['published with a newer draft'].id))
    expect(pages.draft.url).toBe(`/admin/collections/airport-pages/${pages.draft.id}`)

    // A satellite tower carries its TRACON as its parent facility.
    expect(
      await payload.findByID({
        collection: 'positions',
        id: records.positions.LOU_TWR.id,
        user,
        overrideAccess: false,
      }),
    ).toMatchObject({ parentFacilityId: 'SDF', parentFacilityName: 'Louisville ATCT/TRACON' })

    // Each scenario picks an ATCTrainer scenario, and has its name, airport and student position.
    const { docs: scenarios } = await payload.find({
      collection: 'scenarios',
      sort: 'name',
      depth: 0,
      user,
      overrideAccess: false,
    })
    const { LOU_TWR, IND_83_CTR } = records.positions
    expect(
      scenarios.map((one) => [
        one.name,
        one.atctrainerScenario,
        one.airport,
        one.studentPosition,
        one.retired,
      ]),
    ).toEqual([
      ['Example Event Rush', records['atctrainer-scenarios'].rush.id, 'XAA', LOU_TWR.id, false],
      ['Example Morning Push', records['atctrainer-scenarios'].push.id, 'XAA', LOU_TWR.id, false],
      ['Example Old Ground', records['atctrainer-scenarios'].old.id, 'XAA', LOU_TWR.id, true],
      ['Example Quiet Sector', records['atctrainer-scenarios'].quiet.id, '', IND_83_CTR.id, false],
    ])

    // One event is tied to an aircraft of the pick, one vNAS gives no flight plan; the rest are by hand.
    const push = scenarios.find((one) => one.id === records.scenarios['ground-push'].id)
    expect(
      push?.events?.map((event) => [
        event.aircraft,
        event.callsign,
        event.aircraftType,
        event.difficulty,
      ]),
    ).toEqual([
      [null, 'EXA101', 'B738', 'easy'],
      ['example-aircraft-10', 'N902XX', 'C172', 'easy'],
      [null, 'EXA202', 'A321', 'medium'],
      [null, null, null, 'hard'],
    ])
    // So that one has details of its own.
    expect(push?.events?.map(({ flightPlan }) => flightPlan?.rules)).toEqual([
      null,
      'vfr',
      null,
      null,
    ])

    // A scenario names a position vNAS has since dropped.
    const release = await payload.findByID({
      collection: 'scenarios',
      id: records.scenarios['departure-release'].id,
      depth: 1,
      user,
      overrideAccess: false,
    })
    expect(release.teacherPosition).toMatchObject({ callsign: 'PKB_TWR', retired: true })

    // A lesson plan with a required row and an optional row.
    const together = await payload.findByID({
      collection: 'lesson-plans',
      id: records['lesson-plans']['X-GC-3'].id,
      depth: 0,
      user,
      overrideAccess: false,
    })
    expect(together.tasks?.map(({ task, required }) => ({ task, required }))).toEqual([
      { task: records.tasks.R3.id, required: true },
      { task: records.tasks.R1b.id, required: false },
    ])

    // A lesson plan with an outline three levels deep, its picks naming its own resources.
    const outlined = await payload.findByID({
      collection: 'lesson-plans',
      id: records['lesson-plans']['X-GC-1 (edition 3)'].id,
      depth: 0,
      user,
      overrideAccess: false,
    })
    const [diagram, answers] = outlined.resources!.map(({ id }) => id)
    expect(outlined.lessonOutline).toMatchObject([
      { title: 'Introduction', resources: [], items: [] },
      {
        title: 'Reading the diagram',
        resources: [diagram],
        items: [
          {
            title: 'Runways and taxiways',
            items: [{ title: 'Hold-short lines', resources: [answers, diagram] }, {}],
          },
          { title: 'Ramps' },
        ],
      },
      { title: 'Debrief' },
    ])

    // A lesson plan for the grid: eight rows, the last on a task retired since.
    const ground = await payload.findByID({
      collection: 'lesson-plans',
      id: records['lesson-plans']['X-GC-4 (edition 3)'].id,
      depth: 1,
      user,
      overrideAccess: false,
    })
    expect(ground.tasks).toHaveLength(8)
    expect(ground.tasks?.at(-1)?.task).toMatchObject({ name: 'Closing a taxiway', retired: true })
  })

  it('makes routes, ADRs and releases of two centers, and a routing editor of each, both and none', async () => {
    const { records } = await seedCheck(payload)
    const { adars, adrs } = records
    const zid = {
      adars: [
        adars.permanent,
        adars.event,
        adars.adar,
        adars.excludes,
        adars.undefined,
        adars.silent,
      ],
      adrs: [adrs.full, adrs.plain, adrs.silent, adrs.excludes],
    }
    const zyy = { adars: [adars.zyy, adars.zyyAdar], adrs: [adrs.zyy] }
    const ids = (made: { id: string }[]) => made.map(({ id }) => id).sort()
    const signedIn = async (name: string) =>
      (
        await payload.login({
          collection: 'users',
          data: { email: `${name}@example.test`, password: PASSWORD },
        })
      ).user
    const all = { pagination: false, depth: 0, overrideAccess: false } as const
    const readBy = async (name: string) => {
      const user = await signedIn(name)
      return {
        adars: ids((await payload.find({ collection: 'adars', user, ...all })).docs),
        adrs: ids((await payload.find({ collection: 'adrs', user, ...all })).docs),
      }
    }
    expect(await readBy('routing')).toEqual({ adars: ids(zid.adars), adrs: ids(zid.adrs) })
    expect(await readBy('routing-zyy')).toEqual({ adars: ids(zyy.adars), adrs: ids(zyy.adrs) })
    expect(await readBy('routing-both')).toEqual({
      adars: ids([...zid.adars, ...zyy.adars]),
      adrs: ids([...zid.adrs, ...zyy.adrs]),
    })
    await expect(readBy('routing-none')).rejects.toThrow(
      'You are not allowed to perform this action.',
    )

    // The upload screen: each one's centers' releases, and ZYY's failed upload for its editors alone.
    const screen = async (name: string) => {
      const opening = await openAdaptationUpload(payload, (await signedIn(name)) ?? null)
      if ('redirect' in opening) throw new Error(`${name} was sent to ${opening.redirect}`)
      return {
        releases: opening.releases
          .filter(({ uploadedAt }) => uploadedAt)
          .map((each) => `${each.artcc ?? 'shared'} ${each.name} by ${each.uploadedBy}`),
        attempts: opening.lastAttempts.map(({ of, ended }) => [of, ended]),
      }
    }
    const shared = 'shared ACCriteria.xml by routing@example.test'
    const ofZid = ['ZID ADAR.xml', 'ZID ADR.xml'].map((file) => `${file} by routing@example.test`)
    const ofZyy = ['ZYY ADAR.xml', 'ZYY ADR.xml'].map(
      (file) => `${file} by routing-zyy@example.test`,
    )
    const attempts = [[{ kind: 'center', artcc: 'ZYY' }, 'failed']]
    expect(await screen('routing')).toEqual({ releases: [shared, ...ofZid], attempts: [] })
    expect(await screen('routing-zyy')).toEqual({ releases: [shared, ...ofZyy], attempts })
    expect(await screen('routing-both')).toEqual({
      releases: [shared, ...ofZid, ...ofZyy],
      attempts,
    })
    expect(await screen('routing-none')).toEqual({ releases: [shared], attempts: [] })
    expect(records['adaptation-data'].releases.url).toBe('/admin/globals/adaptation-data')
  })

  it('makes ATCTrainer scenarios, and a training admin who isn’t the CMS admin to read them', async () => {
    const { records, accounts } = await seedCheck(payload)
    expect(accounts.find(({ email }) => email === 'training@example.test')?.roles).toEqual([
      'training:admin',
    ])
    const { user } = await payload.login({
      collection: 'users',
      data: { email: 'training@example.test', password: PASSWORD },
    })
    const { docs } = await payload.find({
      collection: 'atctrainer-scenarios',
      depth: 0,
      user,
      overrideAccess: false,
    })
    expect(docs.map(({ name }) => name)).toEqual([
      'Example Event Rush',
      'Example Morning Push',
      'Example Old Ground',
      'Example Quiet Sector',
    ])
    const [, push, , quiet] = docs
    expect(push).toMatchObject({
      airport: records.airports.KXAA.id,
      studentPosition: records.positions.LOU_TWR.id,
    })
    expect(quiet.airportCode ?? null).toBeNull()

    // For the aircraft table: each kind of start, aircraft with no flight plan, and a removed one, last.
    const aircraft = aircraftOf(push)
    expect(aircraft).toHaveLength(12)
    expect(new Set(aircraft.map(({ start }) => start?.type))).toEqual(
      new Set(['Parking', 'OnRunway', 'FixOrFrd', 'Coordinates']),
    )
    expect(aircraft.filter(({ flightPlan }) => flightPlan === null)).toHaveLength(2)
    expect(aircraft.map(({ removed }) => removed).indexOf(true)).toBe(11)
  })

  it('makes books, one with pages three levels deep and an editor of its own', async () => {
    const { records } = await seedCheck(payload)
    const signedIn = async (email: string) =>
      (await payload.login({ collection: 'users', data: { email, password: PASSWORD } })).user
    const booksEditor = await signedIn('books@example.test')
    const named = await signedIn('book-editor@example.test')
    const read = async (user: typeof named) => ({
      books: (
        await payload.find({ collection: 'books', sort: 'title', user, overrideAccess: false })
      ).docs.map(({ id, audience }) => [id, audience]),
      paths: (
        await payload.find({ collection: 'book-pages', sort: 'path', user, overrideAccess: false })
      ).docs.map(({ path }) => path),
    })

    const { manual, guide, rules, empty, withdrawn } = records.books
    const address = '/reference/example-field-manual'
    const inManual = [
      `${address}/who-to-ask`,
      `${address}/working-the-example-tower`,
      `${address}/working-the-example-tower/handing-over`,
      `${address}/working-the-example-tower/handing-over/the-handover-list`,
      `${address}/working-the-example-tower/who-to-ask`,
    ]
    expect(await read(booksEditor)).toEqual({
      books: [
        [manual.id, 'everyone'],
        [guide.id, 'everyone'],
        [rules.id, 'staff'],
        [empty.id, 'staff'],
        [withdrawn.id, 'everyone'],
      ],
      paths: [
        '/guides/example-headset/plugging-it-in',
        ...inManual,
        '/reference/old-example-manual/how-it-was-done',
        '/rules/quiet-hours/when-it-is-quiet',
      ],
    })
    // The manual's editor, who has no role, reads it and its pages alone.
    expect(await read(named)).toEqual({ books: [[manual.id, 'everyone']], paths: inManual })

    // The links: a book page to another, a book page to an airport's, KXAA's history to a book page.
    const pages = records['book-pages']
    const body = async (key: string) =>
      JSON.stringify(
        (await payload.findByID({ collection: 'book-pages', id: pages[key].id, depth: 0 })).body,
      )
    const linkTo = (collection: string, id: string) =>
      `"doc":{"value":"${id}","relationTo":"${collection}"}`
    expect(await body('same slug, level 1')).toContain(linkTo('book-pages', pages['level 3'].id))
    expect(await body('level 3')).toContain(
      linkTo('airport-pages', records['airport-pages'].published.id),
    )
    const { history } = await payload.findByID({
      collection: 'airports',
      id: records.airports.KXAA.id,
      depth: 0,
    })
    expect(JSON.stringify(history)).toContain(linkTo('book-pages', pages['level 1'].id))
    expect(pages['level 3'].url).toBe(`/admin/collections/book-pages/${pages['level 3'].id}`)
  })

  it('makes a book in each state of publishing, and one that meets each refusal', async () => {
    const { records } = await seedCheck(payload)
    const { user } = await payload.login({
      collection: 'users',
      data: { email: 'books@example.test', password: PASSWORD },
    })
    const ask = async (key: string, action: 'status' | 'publish') =>
      (
        await callEndpoint(payload, `/library/books/${records.books[key].id}/${action}`, {
          method: action === 'publish' ? 'post' : 'get',
          user,
          body: action === 'publish' ? {} : undefined,
        })
      ).body
    const refused = (message: string) => ({ errors: [{ message }] })

    const publishedAt = expect.any(String)
    expect(await ask('manual', 'status')).toEqual({ revision: 1, publishedAt, changed: true })
    expect(await ask('guide', 'status')).toEqual({ revision: 2, publishedAt, changed: false })
    const never = { revision: null, publishedAt: null }
    expect(await ask('rules', 'status')).toEqual({ ...never, changed: true })
    expect(await ask('empty', 'status')).toEqual({ ...never, changed: false })

    expect(await ask('withdrawn', 'publish')).toEqual(
      refused('This book is withdrawn. Clear Withdrawn first.'),
    )
    expect(await ask('empty', 'publish')).toEqual(refused('Add a page before publishing.'))
    expect(await ask('rules', 'publish')).toEqual(refused('Say who approved this policy.'))
    expect(await ask('guide', 'publish')).toEqual(refused('Nothing has changed since revision 2.'))

    // Published as the books editor, and listed with the other records.
    const { docs } = await payload.find({ collection: 'book-revisions', depth: 0 })
    expect(docs.map(({ publishedBy }) => publishedBy)).toEqual(
      Array(4).fill(records.users.books.id),
    )
    expect(new Set(Object.values(records['book-revisions']).map(({ id }) => id))).toEqual(
      new Set(docs.map(({ id }) => id)),
    )
  })

  it('refuses a database that has rows, unless asked to reset it', async () => {
    await seedCheck(payload)
    await expect(seedCheck(payload)).rejects.toThrow(/already has rows.*--reset/)

    const again = await seedCheck(payload, { reset: true })
    expect(Object.keys(again.records.tasks)).toHaveLength(22)
    expect((await payload.count({ collection: 'tasks' })).totalDocs).toBe(22)
  })
})
