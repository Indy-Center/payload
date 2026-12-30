import type { PayloadRequest } from 'payload'
import { convertLexicalToHTML } from '@payloadcms/richtext-lexical/html'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { aircraftOf, servedAircraft } from '@/atctrainer/aircraft'
import type {
  AtctrainerScenario,
  CourseVersion,
  LessonPlan as LessonPlanRecord,
  Scenario as ScenarioRecord,
} from '@/payload-types'
import type {
  CourseList,
  CourseVersionDocument,
  EventFlightPlan,
  GradePoint,
  LessonPlan,
  OutlineItem,
  Scenario,
  ScenarioAircraft,
  TaskRef,
} from './document'
import { heldDetails } from './flight-plan-details'
import type { OutlineItemRow } from './lesson-outline'
import { estimateCourse } from './estimated-weeks'
import { idOf } from './ids'
import { locationsInOrder } from './locations'
import { BODY_DEPTH, BODY_POPULATE } from './rich-text'
import { loadTaskTree, type TaskTree } from './task-tree'

/**
 * The version of a course that "current" or "draft" names, or null. Current is whichever version
 * the course points at; draft is its newest draft.
 */
export async function findCourseVersion(
  req: PayloadRequest,
  code: string,
  which: 'current' | 'draft',
): Promise<{ courseId: string; versionId: string } | null> {
  const { docs } = await req.payload.find({
    collection: 'courses',
    where: { code: { equals: code } },
    depth: 0,
    limit: 1,
    req,
  })
  const course = docs[0]
  if (!course) return null

  if (which === 'current') {
    const versionId = idOf(course.currentVersion)
    return versionId ? { courseId: course.id, versionId } : null
  }

  const drafts = await req.payload.find({
    collection: 'course-versions',
    where: { course: { equals: course.id }, status: { equals: 'draft' } },
    sort: '-number',
    depth: 0,
    limit: 1,
    req,
  })
  const draft = drafts.docs[0]
  return draft ? { courseId: course.id, versionId: draft.id } : null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Whether this id names a published edition, current or older. A draft, an unknown id and one
 * that isn't an id at all are all no.
 */
export async function isPublishedEdition(req: PayloadRequest, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false
  const { totalDocs } = await req.payload.count({
    collection: 'course-versions',
    where: { id: { equals: id }, status: { equals: 'published' } },
    req,
  })
  return totalDocs > 0
}

/** Every course, by code, with its current version and its newest draft. */
export async function buildCourseList(req: PayloadRequest): Promise<CourseList> {
  const [courses, versions] = await Promise.all([
    req.payload.find({ collection: 'courses', sort: 'code', pagination: false, depth: 0, req }),
    req.payload.find({
      collection: 'course-versions',
      pagination: false,
      depth: 0,
      select: { course: true, number: true, status: true },
      req,
    }),
  ])

  return {
    courses: courses.docs.map((course) => {
      const currentId = idOf(course.currentVersion)
      const current = versions.docs.find((version) => version.id === currentId)
      const draft = versions.docs
        .filter((version) => idOf(version.course) === course.id && version.status === 'draft')
        .sort((a, b) => b.number - a.number)[0]
      return {
        id: course.id,
        code: course.code,
        title: course.title,
        authors: course.authors ?? [],
        currentVersion: current ? { id: current.id, number: current.number } : null,
        draftVersion: draft ? { id: draft.id, number: draft.number } : null,
      }
    }),
  }
}

/** One whole course version, resolved, in the shape `document.ts` promises. */
export async function buildCourseVersionDocument(
  req: PayloadRequest,
  versionId: string,
): Promise<CourseVersionDocument> {
  const { payload } = req
  const version: CourseVersion = await payload.findByID({
    collection: 'course-versions',
    id: versionId,
    depth: 0,
    req,
  })
  const course = await payload.findByID({
    collection: 'courses',
    id: idOf(version.course)!,
    depth: 0,
    req,
  })

  const plans = await payload.find({
    collection: 'lesson-plans',
    where: { courseVersion: { equals: version.id } },
    pagination: false,
    // Deep enough to fill in images in the body.
    depth: 1,
    req,
  })
  const plansById = new Map(plans.docs.map((plan) => [plan.id, plan]))
  // The bodies again, filled in with only what the page draws (BODY_POPULATE).
  const bodies = await payload.find({
    collection: 'lesson-plans',
    where: { courseVersion: { equals: version.id } },
    pagination: false,
    depth: BODY_DEPTH,
    select: { body: true },
    populate: BODY_POPULATE,
    req,
  })
  const bodiesById = new Map(bodies.docs.map((plan) => [plan.id, plan.body ?? null]))
  const tree = await loadTaskTree(req)
  const scenarios = await payload.find({
    collection: 'scenarios',
    where: { course: { equals: course.id } },
    pagination: false,
    depth: 0,
    req,
  })
  const positionOf = await loadScenarioPositions(
    req,
    scenarios.docs.flatMap((record) => [record.studentPosition, record.teacherPosition]),
  )
  const pickOf = await loadPicks(
    req,
    scenarios.docs.map((record) => record.atctrainerScenario),
  )
  const scenariosById = new Map(
    scenarios.docs.map((record) => [
      record.id,
      scenario(record, pickOf(record.atctrainerScenario), positionOf),
    ]),
  )
  const scaleId = idOf(version.gradingScale)
  const scale = scaleId
    ? await payload.findByID({ collection: 'grading-scales', id: scaleId, depth: 0, req })
    : null
  const points: GradePoint[] = (scale?.points ?? []).map((point, index) => ({
    position: index + 1,
    label: point.label,
    description: point.description ?? '',
    number: point.number ?? null,
  }))
  const point = (position: number | null | undefined) =>
    points.find((candidate) => candidate.position === position) ?? null
  const codeOf = await loadCredentialCodes(req, [
    ...(course.prerequisites ?? []).flatMap((row) => row.anyOf ?? []),
    course.credentialIssued,
  ])

  return {
    course: {
      id: course.id,
      code: course.code,
      title: course.title,
      authors: course.authors ?? [],
      prerequisitesNote: course.prerequisitesNote ?? '',
      // Saving keeps hours and position types together, so hours alone say whether it is set.
      consolidation:
        course.consolidation?.hours != null
          ? {
              hours: course.consolidation.hours,
              positionTypes: course.consolidation.positionTypes ?? [],
            }
          : null,
      ratingExam: course.ratingExam === 'none' ? null : (course.ratingExam ?? null),
      academyExam: course.academyExam === 'none' ? null : (course.academyExam ?? null),
      estimatedWeeks: (await estimateCourse(req, course))?.weeks ?? null,
      moodleUrl: course.moodleUrl || null,
      prerequisites: (course.prerequisites ?? []).map((row) => ({
        anyOf: (row.anyOf ?? []).map(codeOf).filter((code): code is string => code !== null),
      })),
      credentialIssued: codeOf(course.credentialIssued),
    },
    version: {
      id: version.id,
      number: version.number,
      status: version.status,
      description: version.description ?? '',
      time: version.time ?? null,
      completionStandard: version.completionStandard ?? '',
      updatedAt: version.updatedAt,
    },
    scale: scale ? { id: scale.id, name: scale.name, points } : null,
    defaultMinimum: point(version.defaultMinimum),
    modules: (version.modules ?? []).map((module) => ({
      id: module.id ?? '',
      title: module.title,
      description: module.description ?? '',
      lessonPlans: (module.lessonPlans ?? [])
        .map((plan) => plansById.get(idOf(plan) ?? ''))
        .filter((plan): plan is LessonPlanRecord => plan !== undefined)
        .map((plan) => ({
          ...lessonPlan(plan, bodiesById.get(plan.id) ?? null, tree, scenariosById),
          minimum: point(plan.minimum),
        })),
    })),
  }
}

/** Looks up the codes of the named credentials, retired ones included. */
async function loadCredentialCodes(
  req: PayloadRequest,
  named: (string | { id: string } | null | undefined)[],
): Promise<(credential: string | { id: string } | null | undefined) => string | null> {
  const ids = [...new Set(named.map(idOf).filter((id): id is string => id !== null))]
  const { docs } =
    ids.length === 0
      ? { docs: [] }
      : await req.payload.find({
          collection: 'credentials',
          where: { id: { in: ids } },
          select: { code: true },
          pagination: false,
          depth: 0,
          req,
        })
  const codes = new Map(docs.map((credential) => [credential.id, credential.code]))
  return (credential) => codes.get(idOf(credential) ?? '') ?? null
}

function taskRef(tree: TaskTree, task: string | { id: string }): TaskRef {
  const id = idOf(task)!
  return { id, number: tree.number(id), name: tree.get(id)?.name ?? '' }
}

/** A lesson plan task's statements, as its task has them today (0066). */
function statementsOf(tree: TaskTree, task: string | { id: string }) {
  const found = tree.get(idOf(task)!)
  return { knowledge: found?.knowledgeStatement ?? '', skill: found?.skillStatement ?? '' }
}

/**
 * Looks up the named positions' vNAS ids, as a scenario serves them (0073), retired ones
 * included: a position vNAS has dropped stays on the scenario that names it.
 */
async function loadScenarioPositions(
  req: PayloadRequest,
  named: (string | { id: string } | null | undefined)[],
): Promise<(position: string | { id: string }) => string> {
  const ids = [...new Set(named.map(idOf).filter((id): id is string => id !== null))]
  const { docs } =
    ids.length === 0
      ? { docs: [] }
      : await req.payload.find({
          collection: 'positions',
          where: { id: { in: ids } },
          select: { vnasId: true },
          pagination: false,
          depth: 0,
          req,
        })
  const served = new Map(docs.map((position) => [position.id, position.vnasId]))
  // A scenario's positions are required and never deleted, so every one is found.
  return (position) => served.get(idOf(position)!)!
}

type PickedScenario = Pick<AtctrainerScenario, 'vnasId' | 'removed' | 'aircraft'>

/** The ATCTrainer scenarios picked, as the last sync left them, removed ones included (0081). */
async function loadPicks(
  req: PayloadRequest,
  named: (string | { id: string } | null | undefined)[],
): Promise<(pick: string | { id: string } | null | undefined) => PickedScenario | null> {
  const ids = [...new Set(named.map(idOf).filter((id): id is string => id !== null))]
  const { docs } =
    ids.length === 0
      ? { docs: [] }
      : await req.payload.find({
          collection: 'atctrainer-scenarios',
          where: { id: { in: ids } },
          select: { vnasId: true, removed: true, aircraft: true },
          pagination: false,
          depth: 0,
          overrideAccess: true,
          req,
        })
  const picks = new Map(docs.map((pick) => [pick.id, pick]))
  return (pick) => picks.get(idOf(pick) ?? '') ?? null
}

/**
 * The details an author wrote on an event, served only while they are used: with their rules, on an
 * event tied to an aircraft of the pick that vNAS gives no flight plan.
 */
function eventFlightPlan(
  event: NonNullable<ScenarioRecord['events']>[number],
  aircraft: ScenarioAircraft[],
): EventFlightPlan | null {
  const tiedTo = aircraft.find(({ id }) => id === event.aircraft)
  if (!tiedTo || tiedTo.flightPlan) return null
  const details = heldDetails(event.flightPlan)
  return details?.rules ? { ...details, rules: details.rules } : null
}

function scenario(
  record: ScenarioRecord,
  pick: PickedScenario | null,
  positionOf: (position: string | { id: string }) => string,
): Scenario {
  const aircraft = pick ? aircraftOf(pick).map(servedAircraft) : []
  return {
    id: record.id,
    name: record.name,
    airport: record.airport ?? '',
    studentPosition: positionOf(record.studentPosition),
    teacherPosition: positionOf(record.teacherPosition),
    description: record.description ?? '',
    events: (record.events ?? []).map((event) => ({
      id: event.id ?? '',
      difficulty: event.difficulty,
      callsign: event.callsign ?? '',
      aircraftType: event.aircraftType ?? '',
      description: event.description,
      aircraft: event.aircraft || null,
      flightPlan: eventFlightPlan(event, aircraft),
    })),
    atctrainer: '',
    vnasId: pick?.vnasId ?? '',
    removedFromVnas: pick?.removed === true,
    aircraft,
    retired: record.retired ?? false,
  }
}

/**
 * A lesson outline's items (0078), every level with `items` and unset strings as ''. A pick is
 * served only while this lesson plan still has that resource row.
 */
function outlineItems(
  rows: readonly OutlineItemRow[] | null | undefined,
  resources: readonly { id: string }[],
): OutlineItem[] {
  const known = new Set(resources.map((resource) => resource.id))
  return (rows ?? []).map((row) => ({
    id: row.id ?? '',
    title: row.title,
    body: row.body ?? '',
    teacherNote: row.teacherNote ?? '',
    resources: (row.resources ?? []).filter((id) => known.has(id)),
    items: outlineItems(row.items, resources),
  }))
}

function lessonPlan(
  plan: LessonPlanRecord,
  /** The body filled in for the library: `plan.body` is filled in fully, for `bodyHtml`. */
  body: LessonPlanRecord['body'],
  tree: TaskTree,
  scenarios: Map<string, Scenario>,
): LessonPlan {
  const servedResources: LessonPlan['resources'] = (plan.resources ?? []).map((resource) => ({
    id: resource.id ?? '',
    title: resource.title,
    url: resource.url,
    teacherOnly: resource.teacherOnly ?? false,
    note: resource.note ?? '',
  }))
  return {
    id: plan.id,
    code: plan.code ?? '',
    title: plan.title ?? '',
    description: plan.description ?? '',
    body: body as SerializedEditorState | null,
    bodyHtml: plan.body
      ? convertLexicalToHTML({ data: plan.body as SerializedEditorState, disableContainer: true })
      : '',
    time: plan.time ?? null,
    isExam: plan.isExam ?? false,
    locations: locationsInOrder(plan.locations),
    minimum: null,
    tasks: (plan.tasks ?? []).map((row) => ({
      id: row.id ?? '',
      task: taskRef(tree, row.task),
      required: row.required ?? true,
      statements: statementsOf(tree, row.task),
      teacherNotes: row.teacherNotes ?? '',
    })),
    resources: servedResources,
    outline: outlineItems(plan.lessonOutline, servedResources),
    scenarios: (plan.scenarios ?? [])
      .map((offered) => scenarios.get(idOf(offered) ?? ''))
      .filter((offered): offered is Scenario => offered !== undefined),
  }
}
