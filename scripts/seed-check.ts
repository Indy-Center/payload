/**
 * Fills an empty local database with made-up accounts and courseware, so a browser check of any
 * screen starts from the same data:
 *
 *   npx tsx scripts/seed-check.ts            # refuses a database that already has rows
 *   npx tsx scripts/seed-check.ts --reset    # empties every table first
 *
 * Runs against DATABASE_URL through the Local API, below access. Prints a JSON map of every
 * record it made (id and admin URL), then the accounts. Everything is made up: the repository is
 * public.
 *
 * To add rows for a new collection or field, add or extend its one `seed…` function below and
 * call it from `seedCheck`; each returns the records it made, keyed by a short name.
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createLocalReq, getPayload, type CollectionSlug, type Payload } from 'payload'
import type { AtctrainerAircraft, AtctrainerFlightPlan } from '../src/atctrainer/aircraft'
import { publishBook } from '../src/books/publishing'
import { inTransaction } from '../src/courseware/edition-actions'
import { publishingFaults } from '../src/courseware/publishing'
import { resetDatabase } from '../src/dev/reset-database'
import { CREDENTIALS } from '../src/migrations/20261026_030346_credentials'
import { SIMULATORS } from '../src/migrations/20261230_005838_simulators'
import config from '../src/payload.config'
import { storedFrom } from '../src/positions/sync'
import { readPositions } from '../src/positions/vnas'
import { recordProgress } from '../src/routing/adaptation/progress'
import { ADAPTATION_UPLOAD } from '../src/routing/edited-since-upload'

/** A record the seed made, and where the admin shows it. */
export type Made = { id: string; url: string }
/** The records of one collection, by the short name this file gives each. */
type MadeIn = Record<string, Made>
/** Everything the seed made, by the slug of its collection or Global. */
export type SeedMap = Record<string, MadeIn>

export const PASSWORD = 'seed-check-password'

export type SeedAccount = {
  email: string
  cid: string
  roles: string[]
  /** The centers a routing editor edits for. */
  artccs?: string[]
  password: string
}
export type SeedResult = { records: SeedMap; accounts: SeedAccount[] }

const POSITIONS_FIXTURE = path.resolve(
  import.meta.dirname,
  '../tests/int/positions/fixtures/vnas-zid.json',
)

const made = (collection: string, id: string): Made => ({
  id,
  url: `/admin/collections/${collection}/${id}`,
})

/** Creates one record below access and files it under `key`. */
async function make(
  payload: Payload,
  into: MadeIn,
  collection: CollectionSlug,
  key: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each call site is checked by the collection's own validation
  data: Record<string, any>,
): Promise<string> {
  const doc = await payload.create({ collection, data, depth: 0, overrideAccess: true })
  into[key] = made(collection, doc.id)
  return doc.id
}

/** Every collection that holds a row: a database is empty only when this is `[]`. */
async function collectionsWithRows(payload: Payload): Promise<string[]> {
  const withRows: string[] = []
  for (const { slug } of payload.config.collections) {
    // Payload's own record of applied migrations is not content, and a reset keeps it.
    if (slug.startsWith('payload-migrations')) continue
    const { totalDocs } = await payload.count({ collection: slug, overrideAccess: true })
    if (totalDocs > 0) withRows.push(slug)
  }
  return withRows
}

// ---------------------------------------------------------------------------------------------
// Accounts

const ACCOUNTS: SeedAccount[] = [
  {
    email: 'admin@example.test',
    cid: '1000001',
    roles: ['cms:admin', 'training:admin'],
    password: PASSWORD,
  },
  { email: 'lead@example.test', cid: '1000002', roles: ['training:lead'], password: PASSWORD },
  // A training admin who isn't the CMS admin.
  { email: 'training@example.test', cid: '1000009', roles: ['training:admin'], password: PASSWORD },
  { email: 'author@example.test', cid: '1000003', roles: [], password: PASSWORD },
  {
    email: 'routing@example.test',
    cid: '1000004',
    roles: ['routing:editor'],
    artccs: ['ZID'],
    password: PASSWORD,
  },
  // Routing editors of ZYY, a made-up second center, of both, and of none.
  {
    email: 'routing-zyy@example.test',
    cid: '1000010',
    roles: ['routing:editor'],
    artccs: ['ZYY'],
    password: PASSWORD,
  },
  {
    email: 'routing-both@example.test',
    cid: '1000011',
    roles: ['routing:editor'],
    artccs: ['ZID', 'ZYY'],
    password: PASSWORD,
  },
  {
    email: 'routing-none@example.test',
    cid: '1000012',
    roles: ['routing:editor'],
    password: PASSWORD,
  },
  {
    email: 'airports@example.test',
    cid: '1000005',
    roles: ['airports:editor'],
    password: PASSWORD,
  },
  // No role: KXAA lists this CID among its editors.
  { email: 'named-editor@example.test', cid: '1000006', roles: [], password: PASSWORD },
  { email: 'books@example.test', cid: '1000007', roles: ['books:editor'], password: PASSWORD },
  // No role: the Example Field Manual lists this CID among its editors.
  { email: 'book-editor@example.test', cid: '1000008', roles: [], password: PASSWORD },
]
const AUTHOR_CID = '1000003'
const NAMED_EDITOR_CID = '1000006'
const BOOK_EDITOR_CID = '1000008'

async function seedUsers(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  for (const account of ACCOUNTS) {
    await make(payload, into, 'users', account.email.split('@')[0], account)
  }
  return into
}

// ---------------------------------------------------------------------------------------------
// Credentials

/** The seven the credentials migration seeds, created only where missing, and one retired. */
const EXTRA_CREDENTIALS = [
  {
    code: 'X-OLD',
    kind: 'endorsement',
    name: 'Retired Example Endorsement',
    description: 'An endorsement Indy no longer issues.',
    rank: null,
    grantedOnArrival: [],
    retired: true,
  },
]

async function seedCredentials(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  for (const credential of [...CREDENTIALS, ...EXTRA_CREDENTIALS]) {
    const { docs } = await payload.find({
      collection: 'credentials',
      where: { code: { equals: credential.code } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (docs[0]) into[credential.code] = made('credentials', docs[0].id)
    else await make(payload, into, 'credentials', credential.code, credential)
  }
  return into
}

// ---------------------------------------------------------------------------------------------
// Frameworks and competencies

async function seedFrameworks(
  payload: Payload,
): Promise<{ frameworks: MadeIn; competencies: MadeIn }> {
  const frameworks: MadeIn = {}
  const competencies: MadeIn = {}
  const usa = await make(payload, frameworks, 'frameworks', 'USA', {
    name: 'USA',
    edition: '2026-10',
  })
  const gcap = await make(payload, frameworks, 'frameworks', 'GCAP', {
    name: 'GCAP',
    edition: '2026-10',
  })

  const usaHeading = await make(payload, competencies, 'competencies', 'USA 1', {
    framework: usa,
    sourceId: '1',
    title: 'Surface operations',
  })
  await make(payload, competencies, 'competencies', 'USA 1.1', {
    framework: usa,
    sourceId: '1.1',
    title: 'Airport knowledge',
    text: 'The controller knows the airport layout and its markings.',
    parent: usaHeading,
    sourceReference: '1-1-1',
    // The pairing sits on the USA competency (decision 0011).
    pairedGcapCode: 'A.1',
  })
  await make(payload, competencies, 'competencies', 'USA 1.2', {
    framework: usa,
    sourceId: '1.2',
    title: 'Coordination',
    text: 'The controller coordinates with adjacent positions.',
    parent: usaHeading,
  })

  const gcapHeading = await make(payload, competencies, 'competencies', 'GCAP A', {
    framework: gcap,
    sourceId: 'A',
    title: 'Aerodrome control',
  })
  await make(payload, competencies, 'competencies', 'GCAP A.1', {
    framework: gcap,
    sourceId: 'A.1',
    title: 'Aerodrome layout',
    text: 'Applies knowledge of the aerodrome layout.',
    parent: gcapHeading,
  })
  await make(payload, competencies, 'competencies', 'GCAP A.2', {
    framework: gcap,
    sourceId: 'A.2',
    title: 'Handoffs',
    text: 'Hands traffic to the next controller.',
    parent: gcapHeading,
  })
  return { frameworks, competencies }
}

// ---------------------------------------------------------------------------------------------
// Sources and tasks

async function seedSources(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'sources', 'handbook', {
    name: 'Example Controller Handbook',
    edition: '2026',
    url: 'https://example.test/handbook',
  })
  await make(payload, into, 'sources', 'airport-guide', {
    name: 'Example Airport Guide',
    url: 'https://example.test/airport-guide',
  })
  return into
}

const LONG_TASK_NAME =
  'Coordinate a departure release with the adjacent facility while holding traffic on the ground and keeping the frequency orderly through a busy push'

/** Nine tasks, three levels deep. Listed parent first; `parent` names an earlier key. */
const TASKS = [
  { key: 'R1', name: 'Airport familiarisation' },
  { key: 'R1a', name: 'Surface markings and signs', parent: 'R1' },
  { key: 'R1a1', name: 'Reading the airport diagram', parent: 'R1a' },
  { key: 'R1b', name: 'Runway and taxiway designators', parent: 'R1' },
  { key: 'R2', name: 'Clearances and readbacks' },
  { key: 'R2a', name: 'Issue an IFR clearance', parent: 'R2' },
  { key: 'R2a1', name: 'Handle a clearance amendment', parent: 'R2a', retired: true },
  { key: 'R2b', name: LONG_TASK_NAME, parent: 'R2' },
  { key: 'R3', name: 'Coordination and handoffs' },
]

async function seedTasks(payload: Payload, competencies: MadeIn, sources: MadeIn): Promise<MadeIn> {
  const into: MadeIn = {}
  // Two tasks carry mappings and citations (a place and a title).
  const extras: Record<string, object> = {
    // Knowledge and skill statements: R1a1 and R3 have both, R2a and R2b only a skill, R1b only
    // knowledge, the rest (parents, and the retired one) none. A lesson plan's grid shows them
    // beside each row.
    R1a1: {
      knowledgeStatement: 'The symbols and legends on the airport diagram, and what each shows.',
      skillStatement: 'Find a taxi route on the diagram and describe it in standard phraseology.',
    },
    R2a: { skillStatement: 'Issue a complete IFR clearance without prompting.' },
    R2b: { skillStatement: 'Get a release and hold the departure until it comes.' },
    R1b: {
      knowledgeStatement: 'How runways and taxiways are named and numbered.',
      mappings: [{ competency: competencies['USA 1.1'].id }],
      citations: [
        { source: sources.handbook.id, place: '3-7-2.a', title: 'Runway and taxiway markings' },
      ],
    },
    R3: {
      knowledgeStatement: 'When a handoff is due and what the receiving controller needs.',
      skillStatement: 'Hand off an aircraft and transfer communications in good time.',
      mappings: [
        { competency: competencies['USA 1.2'].id },
        { competency: competencies['GCAP A.1'].id },
      ],
      citations: [
        {
          source: sources['airport-guide'].id,
          place: '2.4',
          title: 'Handing traffic to the tower',
        },
        { source: sources.handbook.id, place: '5-4-1', title: 'Coordination between positions' },
      ],
    },
  }
  for (const task of TASKS) {
    await make(payload, into, 'tasks', task.key, {
      name: task.name,
      parent: task.parent ? into[task.parent].id : undefined,
      retired: task.retired ?? false,
      ...extras[task.key],
    })
  }
  return into
}

// ---------------------------------------------------------------------------------------------
// Grading scale

/**
 * X-GC's scale, a number on every point, and one no edition uses whose points have none yet, to
 * enter numbers on, or to point a draft at and see publishing refused.
 */
async function seedGradingScales(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'grading-scales', 'three-point', {
    name: 'Three-point scale',
    points: [
      { label: 'Needs work', description: 'Not yet at the standard.', number: 1 },
      { label: 'Meets standard', description: 'At the standard.', number: 2 },
      { label: 'Exceeds standard', description: 'Above the standard.', number: 3 },
    ],
  })
  await make(payload, into, 'grading-scales', 'unnumbered', {
    name: 'Unnumbered scale',
    points: [
      { label: 'Not yet', description: 'Below the standard.' },
      { label: 'Nearly', description: 'Close to the standard.' },
      { label: 'There', description: 'At the standard.' },
    ],
  })
  return into
}

// ---------------------------------------------------------------------------------------------
// Optional courses

/**
 * Three made-up optional courses: one for anyone on the roster with no description, and one each
 * for a low and a high certification.
 */
async function seedOptionalCourses(payload: Payload, credentials: MadeIn): Promise<MadeIn> {
  const into: MadeIn = {}
  const course = (key: string, data: object) => make(payload, into, 'optional-courses', key, data)
  await course('ramp', {
    title: 'Example ramp course',
    url: 'https://example.com/optional/ramp',
  })
  await course('flow', {
    title: 'Example flow management',
    description: 'A made-up course on metering arrivals.\nTaken at your own pace.',
    url: 'https://example.com/optional/flow',
    minimum: credentials['A-GC'].id,
  })
  await course('oceanic', {
    title: 'Example oceanic procedures',
    description: 'A made-up course for enroute controllers.',
    url: 'https://example.com/optional/oceanic',
    minimum: credentials['E-RC'].id,
  })
  return into
}

// ---------------------------------------------------------------------------------------------
// Courses, editions, lesson plans and scenarios

const DEFAULT_MINIMUM = 2

type Ctx = {
  payload: Payload
  credentials: MadeIn
  tasks: MadeIn
  scales: MadeIn
  positions: MadeIn
  atctrainerScenarios: MadeIn
}

type Courseware = Record<'courses' | 'course-versions' | 'lesson-plans' | 'scenarios', MadeIn>

/**
 * X-GC (three editions: an older published one, the live one and a draft; four scenarios: one
 * offered by two lesson plans of the draft, one by none, one retired) and X-TWR (no editions). Each
 * scenario picks an ATCTrainer scenario of its own, which gives it its name, airport and student
 * position. Their positions are one shown by vNAS's short name (IND_83_CTR, "FLM 83 · Falmouth
 * 83"), others by a generated one (LOU_TWR is "LOU LC"), and PKB_TWR, which
 * `retireDroppedPosition` retires afterwards, so a scenario names a retired position.
 */
async function seedCourses({
  payload,
  credentials,
  tasks,
  scales,
  positions,
  atctrainerScenarios,
}: Ctx): Promise<Courseware> {
  const out: Courseware = { courses: {}, 'course-versions': {}, 'lesson-plans': {}, scenarios: {} }
  const scale = scales['three-point'].id

  const course = await make(payload, out.courses, 'courses', 'X-GC', {
    code: 'X-GC',
    title: 'Example Ground Control',
    authors: [AUTHOR_CID],
    prerequisites: [
      { anyOf: [credentials['S-LC'].id] },
      { anyOf: [credentials['A-LC'].id, credentials['T-RC'].id] },
    ],
    credentialIssued: credentials['S-GC'].id,
  })
  await make(payload, out.courses, 'courses', 'X-TWR', {
    code: 'X-TWR',
    title: 'Example Tower, self-led',
    estimatedWeeks: { min: 4, max: 8 },
  })

  // Scenarios first: a lesson plan offers them. They hold no tasks.
  const scenarioOne = await make(payload, out.scenarios, 'scenarios', 'ground-push', {
    course,
    atctrainerScenario: atctrainerScenarios.push.id,
    teacherPosition: positions.SDF_D_APP.id,
    description: 'Made-up setup: a push of departures, flight plans already filed.',
    events: [
      {
        difficulty: 'easy',
        callsign: 'EXA101',
        aircraftType: 'B738',
        description: 'Asks for taxi to runway 5L.',
      },
      {
        // N902XX of the pick, which gives it its callsign, type and difficulty, and no flight plan.
        aircraft: 'example-aircraft-10',
        description: 'Asks to taxi for a flight to the north.',
        flightPlan: {
          rules: 'vfr',
          destination: 'northbound',
          altitude: 5500,
          remarks: 'Asks for flight following once airborne.',
        },
      },
      {
        difficulty: 'medium',
        callsign: 'EXA202',
        aircraftType: 'A321',
        description: 'Asks to return to the ramp with a flat tire.',
      },
      {
        // A coordination, not an aircraft.
        difficulty: 'hard',
        description: 'The TMU calls a ground stop for departures to the north.',
      },
    ],
  })
  const scenarioTwo = await make(payload, out.scenarios, 'scenarios', 'departure-release', {
    course,
    atctrainerScenario: atctrainerScenarios.quiet.id,
    teacherPosition: positions.PKB_TWR.id,
    description: 'Made-up setup: a busy departure push with releases to call.',
  })

  // Numbered on save: the first created is edition 1.
  const edition = (key: string) =>
    make(payload, out['course-versions'], 'course-versions', key, {
      course,
      description: 'Made-up edition.',
      time: 600,
      completionStandard: 'Finish every lesson plan at its minimum grade.',
      gradingScale: scale,
      defaultMinimum: DEFAULT_MINIMUM,
    })

  const plan = (key: string, version: string, data: object) =>
    make(payload, out['lesson-plans'], 'lesson-plans', key, {
      courseVersion: version,
      time: 45,
      ...data,
    })
  const publish = (id: string, modules: object[]) =>
    payload.update({
      collection: 'course-versions',
      id,
      data: { modules, status: 'published' },
      depth: 0,
      overrideAccess: true,
    })

  // Edition 1: an older published edition, one module of one lesson plan, which edition 2 replaced.
  const older = await edition('X-GC edition 1')
  const olderLesson = await plan('X-GC-1 (edition 1)', older, {
    code: 'X-GC-1',
    title: 'Finding your way around, first version',
    locations: ['classroom'],
    tasks: [{ task: tasks.R1a1.id }],
  })
  await publish(older, [{ title: 'Getting started', lessonPlans: [olderLesson] }])

  // Edition 2: the live one, two modules, three lesson plans, published. X-GC-1 and X-GC-3 each
  // have an optional row.
  const first = await edition('X-GC edition 2')
  const lessonOne = await plan('X-GC-1', first, {
    code: 'X-GC-1',
    title: 'Finding your way around',
    locations: ['classroom', 'live', 'sweatbox'],
    tasks: [
      { task: tasks.R1a1.id, teacherNotes: 'Ask where the hold-short lines are.' },
      { task: tasks.R1b.id, required: false },
    ],
    resources: [
      {
        title: 'Airport diagram',
        url: 'https://example.com/x-gc/diagram',
        note: 'Point out the hold-short lines on the taxi phase.',
      },
      { title: 'Answer key', url: 'https://example.com/x-gc/answers', teacherOnly: true },
    ],
  })
  const lessonTwo = await plan('X-GC-2', first, {
    code: 'X-GC-2',
    title: 'Issuing clearances',
    minimum: 3,
    locations: ['sweatbox'],
    tasks: [{ task: tasks.R2b.id, teacherNotes: 'Hold the push.' }],
  })
  const lessonThree = await plan('X-GC-3', first, {
    code: 'X-GC-3',
    title: 'Putting it together',
    locations: ['classroom'],
    tasks: [
      { task: tasks.R3.id, teacherNotes: 'Pose a handoff to the tower.' },
      { task: tasks.R1b.id, required: false, teacherNotes: 'Ask for a taxi route.' },
    ],
    scenarios: [scenarioOne, scenarioTwo],
  })
  await publish(first, [
    { title: 'Getting started', lessonPlans: [lessonOne, lessonTwo] },
    { title: 'Working traffic', lessonPlans: [lessonThree] },
  ])
  // X-GC-3 as a lesson plan from before locations existed: published, naming none.
  await payload.update({
    collection: 'lesson-plans',
    id: lessonThree,
    data: { locations: [] },
    depth: 0,
    overrideAccess: true,
  })

  // For the course page's Scenarios tab: one no lesson plan offers, and a retired one.
  await make(payload, out.scenarios, 'scenarios', 'event-rush', {
    course,
    atctrainerScenario: atctrainerScenarios.rush.id,
    teacherPosition: positions.SDF_D_APP.id,
    description: 'Made-up setup: thirty movements in forty minutes. No lesson plan offers it yet.',
  })
  await make(payload, out.scenarios, 'scenarios', 'old-ground', {
    course,
    atctrainerScenario: atctrainerScenarios.old.id,
    teacherPosition: positions.SDF_D_APP.id,
    description: 'Made-up setup from before the taxiway rebuild.',
    retired: true,
  })

  // Edition 3: a draft that passes the publishing check. X-GC-1 has a required and an optional
  // task and a teacher-only resource; it and X-GC-2 both offer the ground push; X-GC-9, in no
  // module, has no tasks yet (the publishing check reads only lesson plans in modules); and
  // Working traffic holds only X-GC-5, an exam with no place named. To see the publishing fault
  // for a place, clear X-GC-2's "Where it can be taught" and publish. X-GC-1 has an outline three levels deep, with picks on two.
  const second = await edition('X-GC edition 3')
  const DIAGRAM = '5eed00000000000000000001'
  const ANSWER_KEY = '5eed00000000000000000002'
  const draftPlan = await plan('X-GC-1 (edition 3)', second, {
    code: 'X-GC-1',
    title: 'Finding your way around, revised',
    locations: ['sweatbox', 'classroom'],
    tasks: [{ task: tasks.R1b.id }, { task: tasks.R3.id, required: false }],
    resources: [
      {
        id: DIAGRAM,
        title: 'Airport diagram',
        url: 'https://example.com/x-gc/diagram',
        note: 'Use pages 3–5 for the taxi phase.',
      },
      {
        id: ANSWER_KEY,
        title: 'Answer key',
        url: 'https://example.com/x-gc/answers',
        teacherOnly: true,
      },
    ],
    lessonOutline: [
      {
        title: 'Introduction',
        body: 'What the lesson covers.\nWhat the student should have read.',
        teacherNote: 'Keep it to five minutes.',
      },
      {
        title: 'Reading the diagram',
        resources: [DIAGRAM],
        items: [
          {
            title: 'Runways and taxiways',
            items: [
              { title: 'Hold-short lines', resources: [ANSWER_KEY, DIAGRAM] },
              { title: 'Hot spots', teacherNote: 'Ask where they would look first.' },
            ],
          },
          { title: 'Ramps', body: 'Who controls what.' },
        ],
      },
      { title: 'Debrief' },
    ],
    scenarios: [scenarioOne],
  })
  const draftTwo = await plan('X-GC-2 (edition 3)', second, {
    code: 'X-GC-2',
    title: 'Issuing clearances, revised',
    locations: ['live'],
    tasks: [{ task: tasks.R2b.id }],
    scenarios: [scenarioOne, scenarioTwo],
  })
  // An exam names no place, and still publishes.
  const draftExam = await plan('X-GC-5 (edition 3)', second, {
    code: 'X-GC-5',
    title: 'Ground exam',
    isExam: true,
    tasks: [{ task: tasks.R3.id }],
  })
  await plan('X-GC-9 (edition 3)', second, {
    code: 'X-GC-9',
    title: 'Not written yet',
    tasks: [],
  })
  await payload.update({
    collection: 'course-versions',
    id: second,
    data: {
      modules: [
        { title: 'Getting started', lessonPlans: [draftPlan, draftTwo] },
        { title: 'Working traffic', description: 'In the sim.', lessonPlans: [draftExam] },
      ],
    },
    depth: 0,
    overrideAccess: true,
  })

  const faults = await publishingFaults(
    await createLocalReq({}, payload),
    await payload.findByID({ collection: 'course-versions', id: second, depth: 0 }),
  )
  if (faults.length > 0) throw new Error(`The draft edition would not publish: ${faults.join(' ')}`)
  return out
}

// ---------------------------------------------------------------------------------------------
// A lesson plan with many tasks, for its grid and "Add tasks"

/**
 * Twelve more tasks under R4, numbered after R3: some with both statements, some with one, and
 * three with none (R4d2, R4g, R4h), which no lesson plan row can grade. R4d has two tasks beneath
 * it, for the picker's ticking. R4j is retired once X-GC-4 uses it.
 */
const GRID_TASKS: { key: string; name: string; parent?: string; k?: string; s?: string }[] = [
  { key: 'R4', name: 'Ground movement' },
  { key: 'R4a', name: 'Taxi out', parent: 'R4', k: 'Standard taxi routes.', s: 'Issue a taxi.' },
  { key: 'R4b', name: 'Taxi in', parent: 'R4', s: 'Taxi an arrival to its gate.' },
  { key: 'R4c', name: 'Hold short', parent: 'R4', k: 'Where hold-short lines are.' },
  { key: 'R4d', name: 'Runway crossings', parent: 'R4', k: 'When a crossing needs a clearance.' },
  { key: 'R4d1', name: 'Crossing an active runway', parent: 'R4d', s: 'Clear a crossing.' },
  { key: 'R4d2', name: 'Crossing at night', parent: 'R4d' },
  { key: 'R4e', name: 'Progressive taxi', parent: 'R4', s: 'Give turn-by-turn instructions.' },
  { key: 'R4f', name: 'Intersection departures', parent: 'R4', k: 'What an intersection gives.' },
  { key: 'R4g', name: 'Pushback', parent: 'R4' },
  { key: 'R4h', name: 'Towing', parent: 'R4' },
  { key: 'R4i', name: 'Vehicles', parent: 'R4', k: 'Vehicle phraseology.', s: 'Work a vehicle.' },
  { key: 'R4j', name: 'Closing a taxiway', parent: 'R4', k: 'How a closure is announced.' },
]

async function seedGridTasks(payload: Payload, into: MadeIn): Promise<void> {
  for (const task of GRID_TASKS) {
    await make(payload, into, 'tasks', task.key, {
      name: task.name,
      parent: task.parent ? into[task.parent].id : undefined,
      knowledgeStatement: task.k,
      skillStatement: task.s,
    })
  }
}

/**
 * X-GC-4, in the draft edition but in none of its modules (it would not publish, holding a retired
 * task), listed under "Not in a module": eight rows, some optional, some with teacher notes, one
 * grading one of two statements, and one whose task is retired.
 */
async function seedGridLessonPlan(
  payload: Payload,
  tasks: MadeIn,
  courseware: Courseware,
): Promise<void> {
  const row = (key: string, extra: object = {}) => ({ task: tasks[key].id, ...extra })
  await make(payload, courseware['lesson-plans'], 'lesson-plans', 'X-GC-4 (edition 3)', {
    courseVersion: courseware['course-versions']['X-GC edition 3'].id,
    code: 'X-GC-4',
    title: 'Moving on the ground',
    time: 60,
    tasks: [
      row('R4a', { teacherNotes: 'Start from the north ramp.' }),
      row('R4b'),
      row('R4c', { required: false }),
      row('R4d1', { teacherNotes: 'Ask before crossing 5L.' }),
      row('R4e', { required: false }),
      row('R4f'),
      row('R4i'),
      row('R4j', { teacherNotes: 'Taxiway B closed today.' }),
    ],
  })
  await payload.update({
    collection: 'tasks',
    id: tasks.R4j.id,
    data: { retired: true },
    overrideAccess: true,
  })
}

// ---------------------------------------------------------------------------------------------
// Positions

/** A CMS admin's short name, in place of the generated `SDF D`. */
const SHORT_NAME_OVERRIDES: Record<string, string> = { SDF_D_APP: 'SDF DR' }

/**
 * A CMS admin's required credentials, in place of the generated ones: each row is the codes of
 * "holds one of these". The fixture has no ground, so an S-LC holder may work SDF_E_TWR, and
 * IND_83_CTR drops its T2-CTR row.
 */
const REQUIRED_CREDENTIAL_OVERRIDES: Record<string, string[][]> = {
  SDF_E_TWR: [['S-LC', 'A-LC']],
  IND_83_CTR: [['E-RC']],
}

/**
 * The seven in the sync's test fixture, stored as the sync stores them, none retired yet.
 * IND_83_CTR has vNAS's short name, the towers their generated ones, and SDF_D_APP an override;
 * SDF_E_TWR and IND_83_CTR have required credentials overrides.
 */
async function seedPositions(payload: Payload, credentials: MadeIn): Promise<MadeIn> {
  const into: MadeIn = {}
  const fromVnas = readPositions(JSON.parse(readFileSync(POSITIONS_FIXTURE, 'utf8')))
  const credentialIds = new Map(Object.entries(credentials).map(([code, made]) => [code, made.id]))
  for (const position of fromVnas) {
    const stored = storedFrom(position, credentialIds)
    const rows = REQUIRED_CREDENTIAL_OVERRIDES[position.callsign]
    await make(payload, into, 'positions', position.callsign, {
      ...stored,
      indyShortName: {
        ...stored.indyShortName,
        override: SHORT_NAME_OVERRIDES[position.callsign] ?? null,
      },
      indyRequiredCredentials: {
        ...stored.indyRequiredCredentials,
        override: rows?.map((codes) => ({ anyOf: codes.map((code) => credentialIds.get(code)!) })),
      },
      // The collection's hook sets the title and the short name served.
      title: '',
      retired: false,
    })
  }
  return into
}

/**
 * Retires PKB_TWR, the fixture's last position, as the sync does when vNAS drops one. It runs
 * after the scenarios are made, since a scenario can only newly pick a live position.
 */
async function retireDroppedPosition(payload: Payload, positions: MadeIn): Promise<void> {
  await payload.update({
    collection: 'positions',
    id: positions.PKB_TWR.id,
    data: { retired: true },
    depth: 0,
    overrideAccess: true,
  })
}

// ---------------------------------------------------------------------------------------------
// Routing

/** Two made-up airports: one with both identifiers, one with only an FAA identifier. */
async function seedAirports(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'airports', 'KXAA', {
    icao: 'KXAA',
    faa: 'XAA',
    iata: 'XAA',
    name: 'Example Regional',
    state: 'IN',
    latitude: 39.5,
    longitude: -86.25,
    artcc: 'ZXA',
  })
  await make(payload, into, 'airports', 'XB1', {
    faa: 'XB1',
    name: 'Example Field',
    state: 'IN',
    latitude: 39.75,
    longitude: -86.5,
    artcc: 'ZXA',
  })
  return into
}

/**
 * Five made-up classes: a short one, one with a long list of types to fill the form, one with the
 * engine and performance filters, one no file defines, and one that only ZYY's records name.
 */
async function seedAircraftClasses(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'aircraft-classes', 'XJET', {
    code: 'XJET',
    label: 'Example jets',
    types: ['B738', 'A320', 'E170'],
  })
  // 400 made-up four-character types, enough to see the form with a long list.
  const many: string[] = []
  for (let letter = 0; letter < 26 && many.length < 400; letter++)
    for (let n = 0; n < 16 && many.length < 400; n++)
      many.push(`${String.fromCharCode(65 + letter)}X${n.toString(36).toUpperCase()}${letter % 10}`)
  await make(payload, into, 'aircraft-classes', 'XPIS', {
    code: 'XPIS',
    label: 'Example pistons',
    types: many,
  })
  await make(payload, into, 'aircraft-classes', 'XENG', {
    facility: 'ZYY',
    code: 'XENG',
    label: 'Example fast turboprops',
    types: ['DH8D', 'AT76'],
    engineTypes: ['T'],
    performance: {
      climbDescentIndicator: 'CLIMB',
      referenceAltitude: 150,
      minAltitudeRate: 1200,
      minSpeedTas: 260,
    },
  })
  // As an upload makes a class that a record names and no file defines.
  await make(payload, into, 'aircraft-classes', 'XNONE', {
    facility: 'ZYY',
    code: 'XNONE',
    label: '',
    defined: false,
  })
  await make(payload, into, 'aircraft-classes', 'XZYY', {
    facility: 'ZYY',
    code: 'XZYY',
    label: 'Example class of ZYY’s',
    types: ['E170'],
  })
  return into
}

/**
 * Four made-up navigation criteria: one with every list filled, under an id the upload fixture also
 * has; one the fixture leaves out; another center's of the first one's id; and one no file defines,
 * as an upload makes it for a record that names it.
 */
async function seedNavCriteria(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'nav-criteria', 'full', {
    facility: 'ZID',
    eramId: 'TST-DEPART',
    group: 'Q9',
    groupFacility: 'ZYY',
    equipmentAnyOf: ['G', 'I'],
    equipmentAllOf: ['D', 'F'],
    surveillanceAnyOf: ['SBL'],
    surveillanceList: 'SBL',
    advancedNavCapabilityList: ['Q7'],
    qualificationJoin: 'any',
    qualifications: [
      { navClass: 'RNV', phase: 'D', level: 1, method: 'GNSS' },
      { navClass: 'RNP', phase: 'E', level: 2, method: 'DME_DME' },
    ],
  })
  await make(payload, into, 'nav-criteria', 'leftOut', {
    facility: 'ZID',
    eramId: 'TST-RETIRED',
    group: 'Q8',
    equipmentAllOf: ['W'],
    qualificationJoin: 'all',
  })
  await make(payload, into, 'nav-criteria', 'otherCenter', {
    facility: 'ZYY',
    eramId: 'TST-DEPART',
    group: 'Q7',
    equipmentAnyOf: ['R'],
    qualificationJoin: 'all',
  })
  await make(payload, into, 'nav-criteria', 'undefined', {
    facility: 'ZYY',
    eramId: 'TST-NOWHERE',
    defined: false,
  })
  return into
}

type RouteParts = { airports: MadeIn; classes: MadeIn; criteria: MadeIn }

/**
 * Eight made-up routes between the seeded airports. Six are ZID's: a permanent manual one, one that
 * excludes a class, an event one, and three that read as if they came from the ADAR file: one to
 * show its note, one naming a class and a criteria no file defines, and a silent one with every
 * field only the file fills. Two are ZYY's: a manual one, and one from its ADAR file with the id of
 * one of ZID's. All values are invented.
 */
async function seedRoutes(
  payload: Payload,
  { airports, classes, criteria }: RouteParts,
): Promise<MadeIn> {
  const into: MadeIn = {}
  const route = (key: string, data: Record<string, unknown>) =>
    make(payload, into, 'adars', key, { artcc: 'ZID', ...data })
  const departures = [airports.KXAA.id]
  const arrivals = [airports.XB1.id]
  await route('permanent', {
    routeString: '..AAAAA..BBBBB.CCCC1.',
    departures,
    arrivals,
    aircraftClasses: [classes.XJET.id],
    navRequirements: [{ criteria: criteria.full.id, priority: 1 }],
    order: 10,
    adminComment: 'Made-up route for checking the form.',
  })
  await route('event', {
    routeString: '..DDDDD..EEEEE.',
    departures: arrivals,
    arrivals: departures,
    event: {
      name: 'Example fly-in',
      start: '2027-06-05T17:00:00.000Z',
      end: '2027-06-05T21:00:00.000Z',
    },
  })
  await route('adar', {
    source: 'adar',
    adarId: 'EXAMPLE-0001',
    routeString: '..FFFFF.GGGG2.',
    departures,
    arrivals,
    lowerAltitude: 0,
    upperAltitude: 99900,
    order: 20,
    autoRouteLimit: 3,
    faaComment: 'Made-up FAA comment for checking the form.',
  })
  await route('excludes', {
    routeString: '..OOOOO..PPPPP.',
    departures,
    arrivals,
    aircraftClasses: [classes.XJET.id],
    excludedAircraftClasses: [classes.XENG.id],
    navRequirements: [{ criteria: criteria.otherCenter.id, priority: 1 }],
    order: 30,
  })
  await route('undefined', {
    source: 'adar',
    adarId: 'EXAMPLE-0002',
    routeString: '..QQQQQ..RRRRR.',
    departures,
    arrivals,
    aircraftClasses: [classes.XNONE.id],
    navRequirements: [{ criteria: criteria.undefined.id, priority: 1 }],
    order: 40,
  })
  await route('silent', {
    source: 'adar',
    adarId: 'EXAMPLE-0003',
    silentRouteString: '..SSSSS..TTTTT.',
    clearanceText: 'MADE-UP CLEARANCE TEXT',
    departures,
    arrivals,
    order: 50,
    departureContentCriteria: ['..SSSSS..'],
    destinationContentCriteria: ['..TTTTT.', '..UUUUU.'],
    transmittedAltitudes: [
      {
        lowerAltitude: 0,
        upperAltitude: 170,
        transmittedAltitude: 130,
        transmittedAltitudeFix: 'TTTTT',
      },
      { lowerAltitude: 171, upperAltitude: 999, transmittedAltitude: 270 },
    ],
  })
  await route('zyy', {
    artcc: 'ZYY',
    routeString: '..WWWWW..XXXXX.',
    departures,
    arrivals,
    aircraftClasses: [classes.XZYY.id],
    order: 10,
  })
  await route('zyyAdar', {
    artcc: 'ZYY',
    source: 'adar',
    adarId: 'EXAMPLE-0001',
    routeString: '..YYYYY..ZZZZZ.',
    departures,
    arrivals,
    order: 20,
  })
  return into
}

/**
 * Five made-up adapted departure routes from the seeded airports. Four are ZID's: one with every
 * field filled but the excluded classes (each kind of transition fix, a crossing line with a route
 * list and one without), one with only what a record must have, a silent one, and one that excludes
 * a class, as its crossing line does. One is ZYY's, with the id of one of ZID's.
 */
async function seedAdrs(
  payload: Payload,
  { airports, classes, criteria }: RouteParts,
): Promise<MadeIn> {
  const into: MadeIn = {}
  const adr = (key: string, data: Record<string, unknown>) =>
    make(payload, into, 'adrs', key, { artcc: 'ZID', ...data })
  await adr('full', {
    adrId: 'EXAMPLE-ADR-1',
    airports: [airports.KXAA.id, airports.XB1.id],
    lowerAltitude: 0,
    upperAltitude: 99900,
    order: 10,
    autoRouteLimit: 90,
    aircraftClasses: [classes.XJET.id],
    navRequirements: [{ criteria: criteria.full.id, priority: 1 }],
    routeString: '.HHHH3.IIIII..',
    procedure: 'HHHH3',
    airways: ['X998', 'X999'],
    protectedAreaOverwrite: 'Prohibit',
    contentCriteria: ['..IIIII..JJJJJ..'],
    faaComment: 'Made-up FAA comment for checking the form.',
    transitionFixes: [
      { fix: 'IIIII', region: 'X1', kind: 'explicit', index: 2 },
      { fix: 'JJJJJ', region: 'X1', kind: 'implicit', procedure: 'HHHH3' },
      { fix: 'KKKKK', region: 'X1', kind: 'append' },
    ],
    crossingLines: [
      {
        lineId: 'EXAMPLE-LINE-1',
        transitionFix: 'IIIII',
        region: 'X1',
        distance: 80,
        lowerAltitude: 0,
        upperAltitude: 23000,
        airports: ['KXAA', 'XB1'],
        classCriteria: [{ facility: 'ZID', code: 'XJET', excluded: false }],
        applicability: 'direct-or-adapted',
        prefersLine: true,
        routeListKind: 'prohibited',
        routeList: [
          { type: 'AIRWAY', routeId: 'X999' },
          { type: 'DP', routeId: 'HHHH3' },
        ],
        points: [
          { latitude: 39.25, longitude: -85.5 },
          { latitude: 39.625, longitude: -85.375 },
          { latitude: 40, longitude: -85.5 },
        ],
      },
      {
        lineId: 'EXAMPLE-LINE-2',
        transitionFix: 'KKKKK',
        region: 'X1',
        distance: 60,
        lowerAltitude: 0,
        upperAltitude: 99900,
        airports: ['KXAA'],
        applicability: 'direct',
        prefersLine: false,
        points: [
          { latitude: 39, longitude: -87 },
          { latitude: 40, longitude: -87 },
        ],
      },
    ],
  })
  await adr('plain', {
    adrId: 'EXAMPLE-ADR-2',
    airports: [airports.KXAA.id],
    lowerAltitude: 0,
    upperAltitude: 23000,
    order: 20,
    routeString: '..LLLLL..',
    transitionFixes: [{ fix: 'LLLLL', region: 'X1', kind: 'explicit', index: 2 }],
  })
  await adr('silent', {
    adrId: 'EXAMPLE-ADR-3',
    airports: [airports.XB1.id],
    lowerAltitude: 0,
    upperAltitude: 99900,
    order: 30,
    silentRouteString: '..MMMMM010020..NNNNN..',
    transitionFixes: [{ fix: 'NNNNN', region: 'X1', kind: 'explicit', index: 4 }],
  })
  await adr('excludes', {
    adrId: 'EXAMPLE-ADR-4',
    airports: [airports.KXAA.id],
    lowerAltitude: 0,
    upperAltitude: 99900,
    order: 40,
    excludedAircraftClasses: [classes.XENG.id],
    routeString: '..VVVVV..',
    transitionFixes: [{ fix: 'VVVVV', region: 'X1', kind: 'explicit', index: 2 }],
    crossingLines: [
      {
        lineId: 'EXAMPLE-LINE-3',
        transitionFix: 'VVVVV',
        region: 'X1',
        distance: 70,
        lowerAltitude: 0,
        upperAltitude: 99900,
        airports: ['KXAA'],
        classCriteria: [
          { facility: 'ZID', code: 'XJET', excluded: false },
          { facility: 'ZYY', code: 'XENG', excluded: true },
        ],
        applicability: 'adapted',
        prefersLine: false,
        points: [
          { latitude: 38, longitude: -87 },
          { latitude: 39, longitude: -87 },
        ],
      },
    ],
  })
  await adr('zyy', {
    artcc: 'ZYY',
    adrId: 'EXAMPLE-ADR-2',
    airports: [airports.KXAA.id],
    lowerAltitude: 0,
    upperAltitude: 23000,
    order: 20,
    aircraftClasses: [classes.XZYY.id],
    routeString: '..WWWWW..',
    transitionFixes: [{ fix: 'WWWWW', region: 'X1', kind: 'explicit', index: 2 }],
  })
  return into
}

/**
 * What the adaptation upload screen shows of past uploads: a made-up release of one file every
 * center shares and of each center's ADAR.xml and ADR.xml, and an upload of ZYY's that failed, which
 * an upload can't be made to do by hand.
 */
async function seedAdaptationData(payload: Payload, users: MadeIn): Promise<MadeIn> {
  const release = (version: string, uploader: Made) => ({
    releaseVersion: version,
    releaseDate: '2027-01-15',
    uploadedAt: '2027-01-16T14:05:00.000Z',
    uploadedBy: uploader.id,
  })
  const zid = users.routing
  const zyy = users['routing-zyy']
  const { id } = await payload.updateGlobal({
    slug: 'adaptation-data',
    data: {
      accriteria: release('x100x100', zid),
      centerReleases: [
        { artcc: 'ZID', file: 'adar', ...release('x101x101', zid) },
        { artcc: 'ZID', file: 'adr', ...release('x102x102', zid) },
        { artcc: 'ZYY', file: 'adar', ...release('x201x201', zyy) },
        { artcc: 'ZYY', file: 'adr', ...release('x202x202', zyy) },
      ],
    },
    depth: 0,
    overrideAccess: true,
  })

  const sender = await payload.findByID({
    collection: 'users',
    id: zyy.id,
    depth: 0,
    overrideAccess: true,
  })
  const attempt = recordProgress(payload, sender, 'upload')
  await attempt.step('receiving the files')
  await attempt.step('reading ADAR.xml (2048 bytes)')
  await attempt.belongsTo({ kind: 'center', artcc: 'ZYY' })
  await attempt.step('comparing with what is stored')
  await attempt.end('failed', 'Error: a made-up failure\n    at example (example.ts:1:1)')
  // The Global's page leads to the upload screen.
  return { releases: { id: String(id), url: '/admin/globals/adaptation-data' } }
}

/**
 * Two made-up coded departure routes: one with every field filled, and one with only what a record
 * must have.
 */
async function seedCdrs(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'cdrs', 'full', {
    code: 'XAAXBBQ1',
    origin: 'KXAA',
    destination: 'KXBB',
    departureFix: 'IIIII',
    routeString: 'KXAA IIIII Q999 JJJJJ KXBB',
    departureCenter: 'ZXA',
    arrivalCenter: 'ZXB',
    traversedCenters: 'ZXA ZXB',
    coordinationRequired: true,
    play: 'EXAMPLE PLAY',
    navEquipment: 3,
  })
  await make(payload, into, 'cdrs', 'plain', {
    code: 'XAAXBBQ2',
    origin: 'KXAA',
    destination: 'KXBB',
    routeString: 'KXAA KKKKK KXBB',
    coordinationRequired: false,
  })
  return into
}

/**
 * Made-up fixes: two of one name in different regions, one of them outside the area, and one of
 * another kind.
 */
async function seedFixes(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  const fix = (key: string, data: object) => make(payload, into, 'fixes', key, data)
  await fix('inArea', {
    fixId: 'IIIII',
    region: 'X1',
    kind: 'WAYPOINT',
    name: 'IIIII',
    latitude: 39.125,
    longitude: -85.504321,
    inArea: true,
  })
  await fix('sameName', {
    fixId: 'IIIII',
    region: 'X2',
    kind: 'WAYPOINT',
    name: 'IIIII',
    latitude: -10.5,
    longitude: 20.25,
    inArea: false,
  })
  await fix('vor', {
    fixId: 'XQX',
    region: 'X1',
    kind: 'VOR',
    name: 'EXAMPLE',
    latitude: 39.75,
    longitude: -86.75,
    inArea: true,
  })
  return into
}

/** A made-up airway through the seeded fixes and one the CMS doesn't store. */
async function seedAirways(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'airways', 'X999', {
    airwayId: 'X999',
    fixes: [
      { fixId: 'XQX', region: 'X1' },
      { fixId: 'IIIII', region: 'X1' },
      { fixId: 'OOOOO', region: 'X3' },
    ],
  })
  return into
}

/** A made-up departure procedure with every field filled: the one the full ADR names. */
async function seedDepartureProcedures(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'departure-procedures', 'HHHH3', {
    procedureId: 'HHHH3',
    rnav: true,
    commonRoute: [
      { fixId: 'HHHHH', region: 'X1' },
      { fixId: 'XQX', region: 'X1' },
    ],
    airports: [
      {
        airport: 'KXAA',
        runwayTransitions: [
          {
            transitionId: 'RW98',
            fixes: [
              { fixId: 'PPPPP', region: 'X1' },
              { fixId: 'HHHHH', region: 'X1' },
            ],
          },
          { transitionId: 'RW99', fixes: [{ fixId: 'HHHHH', region: 'X1' }] },
        ],
      },
      { airport: 'XB1' },
    ],
    transitions: [
      {
        transitionId: 'IIIII',
        fixes: [
          { fixId: 'XQX', region: 'X1' },
          { fixId: 'IIIII', region: 'X1' },
        ],
      },
      { transitionId: 'JJJJJ', fixes: [{ fixId: 'JJJJJ', region: 'X1' }] },
    ],
  })
  return into
}

/** Two made-up arrival procedures: one with every field filled, one with only its id. */
async function seedArrivalProcedures(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  await make(payload, into, 'arrival-procedures', 'KKKKK2', {
    procedureId: 'KKKKK2',
    rnav: true,
    airports: ['XAA', 'XBB'],
    commonRoute: [
      { fixId: 'IIIII', region: 'X1' },
      { fixId: 'HHHHH', region: 'X1' },
    ],
    transitions: [
      {
        transitionId: 'JJJJJ',
        fixes: [
          { fixId: 'JJJJJ', region: 'X1' },
          { fixId: 'IIIII', region: 'X1' },
        ],
      },
      {
        transitionId: 'XQX',
        fixes: [
          { fixId: 'XQX', region: 'X1' },
          { fixId: 'OOOOO', region: 'X3' },
          { fixId: 'IIIII', region: 'X1' },
        ],
      },
    ],
  })
  await make(payload, into, 'arrival-procedures', 'LLLLL1', { procedureId: 'LLLLL1' })
  return into
}

// ---------------------------------------------------------------------------------------------
// ATCTrainer scenarios

/** `n` numbers the aircraft within its scenario. */
const aircraft = (
  n: number,
  data: Omit<AtctrainerAircraft, 'vnasId' | 'presetCommands' | 'removed'> &
    Partial<AtctrainerAircraft>,
): AtctrainerAircraft => ({
  vnasId: `example-aircraft-${n}`,
  presetCommands: [],
  removed: false,
  ...data,
})

const flightPlan = (
  destination: string,
  cruiseAltitude: number,
  route: string,
  data: Partial<AtctrainerFlightPlan> = {},
): AtctrainerFlightPlan => ({
  rules: 'IFR',
  departure: 'KXAA',
  destination,
  cruiseAltitude,
  cruiseSpeed: 440,
  route,
  remarks: 'MADE UP',
  aircraftType: 'B738/L',
  ...data,
})

/** Twelve aircraft that between them have each kind of start, no flight plan, and a removed one. */
const PUSH_AIRCRAFT: AtctrainerAircraft[] = [
  ...['KXBB', 'KXCC', 'KXDD', 'KXEE', 'KXFF', 'KXGG'].map((destination, at) =>
    aircraft(at + 1, {
      callsign: `EXA3${at}1`,
      aircraftType: 'B738',
      difficulty: at < 3 ? 'easy' : 'medium',
      start: { type: 'Parking', parking: `EXAMPLE ${at + 1}` },
      presetCommands: [{ id: `example-command-${at + 1}`, command: 'SAY READY', timeOffset: 60 }],
      flightPlan: flightPlan(
        destination,
        31000 + at * 1000,
        'HHHH3 IIIII X999 JJJJJ X998 KKKKK X997 LLLLL MMMMM NNNNN KKKKK2',
      ),
    }),
  ),
  aircraft(7, {
    callsign: 'EXA371',
    aircraftType: 'A320',
    difficulty: 'hard',
    start: { type: 'OnRunway', runway: '98' },
    flightPlan: flightPlan('KXBB', 28000, 'HHHH3 JJJJJ', { aircraftType: 'A320/L' }),
  }),
  aircraft(8, {
    callsign: 'EXA381',
    aircraftType: 'E170',
    difficulty: 'hard',
    start: { type: 'FixOrFrd', fix: 'IIIII270012', altitude: 9000 },
    flightPlan: flightPlan('KXAA', 9000, 'KKKKK IIIII', {
      departure: 'KXCC',
      aircraftType: 'E170/L',
    }),
  }),
  aircraft(9, {
    callsign: 'N901XX',
    aircraftType: 'C172',
    difficulty: 'medium',
    start: { type: 'Coordinates', heading: 180 },
    flightPlan: flightPlan('XB1', 4500, 'VFR', {
      rules: 'VFR',
      cruiseSpeed: 105,
      aircraftType: 'C172/G',
    }),
  }),
  aircraft(10, {
    callsign: 'N902XX',
    aircraftType: 'C172',
    difficulty: 'easy',
    start: { type: 'Parking', parking: 'EXAMPLE RAMP' },
    flightPlan: null,
  }),
  aircraft(11, {
    callsign: 'N903XX',
    aircraftType: 'BE36',
    difficulty: 'medium',
    start: { type: 'OnRunway', runway: '99' },
    flightPlan: null,
  }),
  aircraft(12, {
    callsign: 'EXA391',
    aircraftType: 'B738',
    difficulty: 'easy',
    start: { type: 'Parking', parking: 'EXAMPLE 9' },
    flightPlan: flightPlan('KXBB', 24000, 'HHHH3 IIIII'),
    removed: true,
  }),
]

/**
 * Four made-up ATCTrainer scenarios, stored as the sync stores them, one for each of X-GC's
 * scenarios to pick: `push`, with an airport and twelve aircraft, too wide for a phone; `quiet`, a
 * center's, with no airport or minimum rating and one aircraft; and `rush` and `old`, with an
 * airport and no aircraft. vNAS has none of them, so a real sync marks all four removed.
 */
async function seedAtctrainerScenarios(
  payload: Payload,
  airports: MadeIn,
  positions: MadeIn,
): Promise<MadeIn> {
  const into: MadeIn = {}
  const position = async (callsign: string) => {
    const { id, vnasId } = await payload.findByID({
      collection: 'positions',
      id: positions[callsign].id,
      depth: 0,
      overrideAccess: true,
    })
    return { studentPosition: id, studentPositionVnasId: vnasId }
  }
  await make(payload, into, 'atctrainer-scenarios', 'push', {
    vnasId: 'example-scenario-1',
    name: 'Example Morning Push',
    minimumRating: 'S1',
    airportCode: 'XAA',
    airport: airports.KXAA.id,
    ...(await position('LOU_TWR')),
    aircraft: PUSH_AIRCRAFT,
  })
  await make(payload, into, 'atctrainer-scenarios', 'quiet', {
    vnasId: 'example-scenario-2',
    name: 'Example Quiet Sector',
    ...(await position('IND_83_CTR')),
    aircraft: [
      aircraft(1, {
        callsign: 'EXA401',
        aircraftType: 'B738',
        difficulty: 'easy',
        start: { type: 'FixOrFrd', fix: 'JJJJJ', altitude: 33000 },
        flightPlan: flightPlan('KXBB', 33000, 'IIIII X999 JJJJJ'),
      }),
    ],
  })
  for (const [key, vnasId, name] of [
    ['rush', 'example-scenario-3', 'Example Event Rush'],
    ['old', 'example-scenario-4', 'Example Old Ground'],
  ])
    await make(payload, into, 'atctrainer-scenarios', key, {
      vnasId,
      name,
      minimumRating: 'S1',
      airportCode: 'XAA',
      airport: airports.KXAA.id,
      ...(await position('LOU_TWR')),
    })
  return into
}

// ---------------------------------------------------------------------------------------------
// Simulators

/** The four the simulators migration makes, created only where missing, and one retired. */
async function seedSimulators(payload: Payload): Promise<MadeIn> {
  const into: MadeIn = {}
  const retired = {
    name: 'Example Flight Sim 9',
    shortName: 'EFS 9',
    slug: 'efs-9',
    order: 9,
    retired: true,
  }
  for (const simulator of [...SIMULATORS, retired]) {
    const { docs } = await payload.find({
      collection: 'simulators',
      where: { slug: { equals: simulator.slug } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    })
    if (docs[0]) into[simulator.slug] = made('simulators', docs[0].id)
    else await make(payload, into, 'simulators', simulator.slug, simulator)
  }
  return into
}

// ---------------------------------------------------------------------------------------------
// An airport's information for pilots

/** A made-up picture: its words on a plain background. Seeding again overwrites its file. */
async function makePicture(payload: Payload, into: MadeIn, key: string, words: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#0b3d5c"/><text x="800" y="470" fill="#ffffff" font-family="sans-serif" font-size="90" text-anchor="middle">${words}</text></svg>`
  const data = Buffer.from(svg)
  const { id } = await payload.create({
    collection: 'media',
    data: { alt: words },
    file: { name: `seed-${key}.svg`, mimetype: 'image/svg+xml', data, size: data.length },
    overwriteExistingFiles: true,
    overrideAccess: true,
  })
  into[key] = made('media', id)
  return id
}

/** Rich text as the editor stores it. */
const richTextNode = (type: string, children: object[], more: object = {}) => ({
  type,
  version: 1,
  direction: 'ltr' as const,
  format: '' as const,
  indent: 0,
  children,
  ...more,
})
const words = (text: string, format = 0) => ({
  type: 'text',
  version: 1,
  detail: 0,
  format,
  mode: 'normal',
  style: '',
  text,
})
const BOLD = 1
const pageLink = (id: string, page: Made, text: string) =>
  richTextNode('link', [words(text)], {
    id,
    version: 3,
    fields: {
      linkType: 'internal',
      newTab: false,
      doc: { relationTo: 'airport-pages', value: page.id },
    },
  })
const tableRow = (headerState: number, ...cells: string[]) =>
  richTextNode(
    'tablerow',
    cells.map((cell) =>
      richTextNode('tablecell', [richTextNode('paragraph', [words(cell)])], {
        headerState,
        colSpan: 1,
        rowSpan: 1,
        backgroundColor: null,
      }),
    ),
  )

/**
 * KXAA's pages, saved as a person saves them, so that each has the versions theirs would: one
 * published with a newer draft, one published that links to it, and one that is only a draft.
 */
async function seedAirportPages(payload: Payload, airports: MadeIn): Promise<MadeIn> {
  const into: MadeIn = {}
  const draft = async (key: string, data: Record<string, unknown>) => {
    const { id } = await payload.create({
      collection: 'airport-pages',
      data: { airport: airports.KXAA.id, ...data } as never,
      draft: true,
      depth: 0,
      overrideAccess: true,
    })
    into[key] = made('airport-pages', id)
    return id
  }
  const save = (id: string, data: Record<string, unknown>, asDraft: boolean) =>
    payload.update({
      collection: 'airport-pages',
      id,
      data: data as never,
      draft: asDraft,
      depth: 0,
      overrideAccess: true,
    })
  const publish = (id: string) => save(id, { _status: 'published' }, false)

  const ramps = await draft('published with a newer draft', {
    title: 'Finding your ramp',
    order: 2,
    summary: 'Which made-up ramp to ask for.',
    body: {
      root: richTextNode('root', [
        richTextNode('heading', [words('The two ramps')], { tag: 'h2' }),
        richTextNode('table', [
          tableRow(1, 'Ramp', 'Who parks there'),
          tableRow(0, 'Example Terminal', 'Airlines'),
          tableRow(0, 'North Ramp', 'Everyone else'),
        ]),
      ]),
    },
  })
  await publish(ramps)
  await save(ramps, { title: 'Finding your ramp, reworded' }, true)

  const lake = await draft('published', {
    title: 'Coming back over the example lake',
    order: 1,
    summary: 'A made-up way back to the field, flown nowhere else.',
    body: {
      root: richTextNode('root', [
        richTextNode('heading', [words('Before the lake')], { tag: 'h2' }),
        richTextNode('paragraph', [
          words('Follow '),
          words('the example shore', BOLD),
          words(' to the field. Once down, see '),
          pageLink('5eed00000000000000000004', into['published with a newer draft'], 'the ramps'),
          words('.'),
        ]),
      ]),
    },
  })
  await publish(lake)

  await draft('draft', {
    title: 'Visiting the example museum',
    order: 3,
    summary: 'Not published yet.',
  })
  return into
}

/**
 * Fills every field pilots are told on KXAA, shows it to pilots and names an editor. Its center
 * becomes ZID, so the first upload of the tests' made-up NASR bundle, which has KXAA, switches it
 * on if it was turned off. Its kind and use stay empty, for that upload to set.
 */
async function seedPilotAirport(
  payload: Payload,
  airports: MadeIn,
  simulators: MadeIn,
  pages: MadeIn,
): Promise<MadeIn> {
  const media: MadeIn = {}
  const field = await makePicture(payload, media, 'field', 'Example Regional from the air')
  const terminal = await makePicture(payload, media, 'terminal', 'The example terminal')
  const ramp = await makePicture(payload, media, 'ramp', 'Terminal ramp map')
  const scenery = await makePicture(payload, media, 'scenery', 'Example scenery')

  await payload.update({
    collection: 'airports',
    id: airports.KXAA.id,
    data: {
      artcc: 'ZID',
      showToPilots: true,
      editors: [NAMED_EDITOR_CID],
      city: 'Exampleton',
      description: 'A made-up regional airport with one long runway, a terminal and a quiet ramp.',
      history: {
        root: richTextNode('root', [
          richTextNode('heading', [words('A made-up beginning')], { tag: 'h2' }),
          richTextNode('paragraph', [
            words('Example Regional opened with '),
            words('one grass runway', BOLD),
            words('. Its whole story is in '),
            richTextNode('link', [words('the example archive')], {
              id: '5eed00000000000000000003',
              version: 3,
              fields: {
                linkType: 'custom',
                newTab: false,
                url: 'https://example.com/example-regional/history',
              },
            }),
            words(', and its lake is on '),
            pageLink('5eed00000000000000000005', pages.published, 'a page of its own'),
            words('.'),
          ]),
          richTextNode(
            'list',
            [
              richTextNode('listitem', [words('The runway was paved.')], { value: 1 }),
              richTextNode('listitem', [words('The terminal opened.')], { value: 2 }),
            ],
            { listType: 'bullet', start: 1, tag: 'ul' },
          ),
        ]),
      },
      images: [
        { image: field, caption: 'The field, looking north.', credit: 'Example Photographer' },
        { image: terminal, caption: 'The terminal at dusk.', credit: 'Another Photographer' },
      ],
      parking: [
        {
          name: 'Example Terminal',
          for: ['airline'],
          rows: [
            {
              who: 'Example Air and Example Express',
              where: 'Gates A1 to A6',
              airlines: ['EXA', 'EXB'],
            },
            { who: 'Example Commuter', where: 'Gates B1 to B4', airlines: ['EXC'] },
          ],
          notes: 'Push back onto the ramp, not the taxiway.',
          image: ramp,
        },
        {
          name: 'North Ramp',
          for: ['general-aviation', 'business'],
          rows: [{ who: 'Visiting light aircraft', where: 'Tie-downs along the fence' }],
          notes: 'Park nose out.',
          image: ramp,
        },
      ],
      scenery: [
        {
          simulators: [simulators['msfs-2024'].id, simulators['x-plane-12'].id],
          title: 'Example Regional Deluxe',
          url: 'https://example.com/scenery/deluxe',
          type: 'payware',
          by: 'developer',
          developer: 'Example Scenery Studio',
          image: scenery,
          credit: 'Example Scenery Studio',
        },
        {
          simulators: [simulators['msfs-2020'].id],
          title: 'Example Regional Basic',
          url: 'https://example.com/scenery/basic',
          type: 'freeware',
          by: 'none',
        },
      ],
    },
    depth: 0,
    overrideAccess: true,
    // The change of center is the seed's, not an edit by hand.
    context: { [ADAPTATION_UPLOAD]: true },
  })
  return media
}

// ---------------------------------------------------------------------------------------------
// Books and their pages

const bookPageLink = (id: string, page: Made, text: string) =>
  richTextNode('link', [words(text)], {
    id,
    version: 3,
    fields: {
      linkType: 'internal',
      newTab: false,
      doc: { relationTo: 'book-pages', value: page.id },
    },
  })

/**
 * Five books. The manual, for everyone, names an editor; its pages go three levels deep, the deepest
 * linking to an airport's page and one at the top level linking to the deepest. Two of its pages
 * have one slug under different parents, so moving the nested one to the top level is refused. It
 * was published once and has changed since. The guide was published twice, and hasn't. The rules, a
 * policy for staff only, are a second address for the manual to collide with, and have one page;
 * they and the empty book, which has none, were never published. The last was, then withdrawn.
 */
async function seedBooks(
  payload: Payload,
  airportPages: MadeIn,
  publisher: Made,
): Promise<{ books: MadeIn; 'book-pages': MadeIn; 'book-revisions': MadeIn }> {
  const books: MadeIn = {}
  const pages: MadeIn = {}
  const revisions: MadeIn = {}
  const manual = await make(payload, books, 'books', 'manual', {
    title: 'Example Field Manual',
    category: 'handbook',
    path: '/reference/example-field-manual',
    audience: 'everyone',
    summary: 'A made-up manual for a field that isn’t there.',
    editors: [BOOK_EDITOR_CID],
  })
  const rules = await make(payload, books, 'books', 'rules', {
    title: 'Made-up Quiet Hours',
    category: 'policy',
    path: '/rules/quiet-hours',
    audience: 'staff',
    summary: 'When the example field keeps quiet.',
  })
  const guide = await make(payload, books, 'books', 'guide', {
    title: 'Example Headset Guide',
    category: 'guide',
    path: '/guides/example-headset',
    audience: 'everyone',
  })
  await make(payload, books, 'books', 'empty', {
    title: 'Made-up Visitor Desk',
    category: 'staff-handbook',
    path: '/staff/visitor-desk',
    audience: 'staff',
  })
  const withdrawn = await make(payload, books, 'books', 'withdrawn', {
    title: 'Old Example Manual',
    category: 'handbook',
    path: '/reference/old-example-manual',
    audience: 'everyone',
  })

  const page = (key: string, data: object) => make(payload, pages, 'book-pages', key, data)
  const top = await page('level 1', {
    book: manual,
    title: 'Working the example tower',
    order: 1,
    summary: 'What a made-up shift is like.',
  })
  const middle = await page('level 2', {
    book: manual,
    parent: top,
    title: 'Handing over',
    order: 1,
  })
  await page('level 3', {
    book: manual,
    parent: middle,
    title: 'The handover list',
    order: 1,
    body: {
      root: richTextNode('root', [
        richTextNode('paragraph', [
          words('Say who is '),
          pageLink('5eed00000000000000000006', airportPages.published, 'coming over the lake'),
          words('.'),
        ]),
      ]),
    },
  })
  await page('same slug, level 2', {
    book: manual,
    parent: top,
    title: 'Who to ask on shift',
    slug: 'who-to-ask',
    order: 2,
  })
  await page('same slug, level 1', {
    book: manual,
    title: 'Who to ask',
    order: 2,
    body: {
      root: richTextNode('root', [
        richTextNode('paragraph', [
          words('Before asking, read '),
          bookPageLink('5eed00000000000000000007', pages['level 3'], 'the handover list'),
          words('.'),
        ]),
      ]),
    },
  })
  await page('in the rules', { book: rules, title: 'When it is quiet', order: 1 })
  const inGuide = await page('in the guide', { book: guide, title: 'Plugging it in', order: 1 })
  await page('in the withdrawn', { book: withdrawn, title: 'How it was done', order: 1 })

  /** Publishes a book as the form does, as the books editor. */
  const publish = async (key: string, sent: { approvedBy?: string; note?: string }) => {
    const user = await payload.findByID({ collection: 'users', id: publisher.id, depth: 0 })
    const req = await createLocalReq({ user: { ...user, collection: 'users' } }, payload)
    const { number } = await inTransaction(req, () => publishBook(req, books[key].id, sent))
    const { docs } = await payload.find({
      collection: 'book-revisions',
      where: { book: { equals: books[key].id }, number: { equals: number } },
      select: {},
      depth: 0,
      overrideAccess: true,
    })
    revisions[`${key} ${number}`] = made('book-revisions', docs[0].id)
  }
  const change = (collection: 'books' | 'book-pages', id: string, data: object) =>
    payload.update({ collection, id, data, depth: 0, overrideAccess: true })

  await publish('manual', { approvedBy: 'The made-up tower chief', note: 'The first edition.' })
  await change('book-pages', middle, { summary: 'Added after the manual was published.' })
  await publish('guide', { approvedBy: 'The example equipment desk' })
  await change('book-pages', inGuide, { summary: 'Which end goes where.' })
  await publish('guide', {
    note: 'Says which end goes where.\nThe rest reads as it did: this note is only long enough to run over several lines of the list, at any width.',
  })
  await publish('withdrawn', { note: 'The only edition.' })
  await change('books', withdrawn, { withdrawn: true })
  return { books, 'book-pages': pages, 'book-revisions': revisions }
}

/** Ends KXAA's history with a link to a book's page, which its named editor can't read. */
async function linkHistoryToBook(payload: Payload, airport: Made, page: Made): Promise<void> {
  const { history } = await payload.findByID({
    collection: 'airports',
    id: airport.id,
    depth: 0,
    overrideAccess: true,
  })
  const more = richTextNode('paragraph', [
    words('How its tower is worked is in '),
    bookPageLink('5eed00000000000000000008', page, 'the example manual'),
    words('.'),
  ])
  await payload.update({
    collection: 'airports',
    id: airport.id,
    data: {
      history: {
        ...history!,
        root: { ...history!.root, children: [...history!.root.children, more] },
      },
    },
    depth: 0,
    overrideAccess: true,
  })
}

// ---------------------------------------------------------------------------------------------

/**
 * Seeds the database `payload` is connected to. Refuses one that has rows unless `reset`, which
 * empties it first.
 */
export async function seedCheck(
  payload: Payload,
  { reset = false }: { reset?: boolean } = {},
): Promise<SeedResult> {
  if (reset) await resetDatabase(payload)
  else {
    const withRows = await collectionsWithRows(payload)
    if (withRows.length > 0)
      throw new Error(
        `The database already has rows (${withRows.join(', ')}). Run with --reset to empty it first.`,
      )
  }

  const records: SeedMap = {}
  records.users = await seedUsers(payload)
  records.credentials = await seedCredentials(payload)
  records['optional-courses'] = await seedOptionalCourses(payload, records.credentials)
  const { frameworks, competencies } = await seedFrameworks(payload)
  records.frameworks = frameworks
  records.competencies = competencies
  records.sources = await seedSources(payload)
  records.tasks = await seedTasks(payload, competencies, records.sources)
  await seedGridTasks(payload, records.tasks)
  records['grading-scales'] = await seedGradingScales(payload)
  records.positions = await seedPositions(payload, records.credentials)
  records.airports = await seedAirports(payload)
  // Before the courses, whose scenarios pick them.
  records['atctrainer-scenarios'] = await seedAtctrainerScenarios(
    payload,
    records.airports,
    records.positions,
  )
  Object.assign(
    records,
    await seedCourses({
      payload,
      credentials: records.credentials,
      tasks: records.tasks,
      scales: records['grading-scales'],
      positions: records.positions,
      atctrainerScenarios: records['atctrainer-scenarios'],
    }),
  )
  await seedGridLessonPlan(payload, records.tasks, records as Courseware)
  await retireDroppedPosition(payload, records.positions)
  records['aircraft-classes'] = await seedAircraftClasses(payload)
  records['nav-criteria'] = await seedNavCriteria(payload)
  const routeParts = {
    airports: records.airports,
    classes: records['aircraft-classes'],
    criteria: records['nav-criteria'],
  }
  records.adars = await seedRoutes(payload, routeParts)
  records.adrs = await seedAdrs(payload, routeParts)
  records['adaptation-data'] = await seedAdaptationData(payload, records.users)
  records.cdrs = await seedCdrs(payload)
  records.fixes = await seedFixes(payload)
  records.airways = await seedAirways(payload)
  records['departure-procedures'] = await seedDepartureProcedures(payload)
  records['arrival-procedures'] = await seedArrivalProcedures(payload)
  records.simulators = await seedSimulators(payload)
  records['airport-pages'] = await seedAirportPages(payload, records.airports)
  records.media = await seedPilotAirport(
    payload,
    records.airports,
    records.simulators,
    records['airport-pages'],
  )
  Object.assign(records, await seedBooks(payload, records['airport-pages'], records.users.books))
  await linkHistoryToBook(payload, records.airports.KXAA, records['book-pages']['level 1'])
  return { records, accounts: ACCOUNTS }
}

async function main() {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => arg !== '--reset')
  if (unknown.length > 0) {
    console.error(`Unknown argument ${unknown[0]}. Only --reset is understood.`)
    process.exit(1)
  }
  const payload = await getPayload({ config: await config })
  try {
    const { records, accounts } = await seedCheck(payload, { reset: args.includes('--reset') })
    console.log(JSON.stringify(records, null, 2))
    console.log('\nAccounts (all with the same password):')
    for (const { email, cid, roles, artccs, password } of accounts) {
      const centers = roles.includes('routing:editor')
        ? ` for ${artccs?.join(' and ') ?? 'no center'}`
        : ''
      console.log(`  ${email}  CID ${cid}  ${roles.join(', ') || 'no role'}${centers}  ${password}`)
    }
  } catch (error) {
    console.error((error as Error).message)
    process.exitCode = 1
  }
  await payload.destroy()
  // Payload leaves handles open that would keep the process waiting.
  process.exit()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
