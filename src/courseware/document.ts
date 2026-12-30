import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import type { ServedAircraft } from '@/atctrainer/aircraft'
import type { CredentialKind } from '@/public/credentials'
import type { PublicPosition } from '@/public/positions'

/**
 * What the CMS serves to the library and to training-tools: the contract.
 *
 * Each read takes a server credential as a bearer token, one key per app (courseware decision
 * 0051): `LIBRARY_API_TOKEN` (the library's) or `TRAINING_API_TOKEN` (training-tools'). A request
 * with neither is 401.
 *
 * - `GET /api/courseware/courses` lists every course with the version numbers it has. Either key.
 * - `GET /api/courseware/courses/:code/current` is one whole course version, or a 404 when the
 *   course has none. Either key.
 * - `GET /api/courseware/courses/:code/draft` is the newest draft, or a 404. `LIBRARY_API_TOKEN`
 *   only: training-tools reads published editions alone.
 * - `GET /api/courseware/versions/:id` is one whole course version, the same document as
 *   `/current` gives for the same edition, for any published edition, current or older. A draft,
 *   an unknown id and a malformed one are all a 404. Either key.
 * - `GET /api/courseware/catalogue` is the task tree, frameworks, competencies and sources,
 *   for task and competency pages, and the credentials Indy issues. Either key.
 *
 * Teacher notes and course authors are included. The library decides what each reader sees;
 * nothing here is ever sent to a browser as it stands. A scenario's `aircraft`, flight plans
 * included, are the teacher's, as its events are: a student is never sent them (decision 0081).
 *
 * Added for training-tools' gradesheets, which the library ignores: the `versions/:id` route
 * above, and
 *
 * - `number` (`number | null`) on every grade point: each of `scale.points`, `defaultMinimum` and
 *   each lesson plan's `minimum` (training-app decision 0047).
 * - `locations` (`('classroom' | 'live' | 'sweatbox')[]`) on every lesson plan, in that order;
 *   `[]` when none, which readers treat as all three.
 */

export type CourseSummary = {
  id: string
  code: string
  title: string
  /** Identity CIDs of the course's authors. */
  authors: string[]
  /** Null until a version of the course has been published. */
  currentVersion: { id: string; number: number } | null
  /** The newest draft version, if there is one. */
  draftVersion: { id: string; number: number } | null
}

export type CourseList = { courses: CourseSummary[] }

/**
 * One point of a grading scale, numbered from 1 in the scale's order (lowest first). `number` is
 * the point's own number, which grades are averaged by (training-app decision 0047): whole, 0 or
 * more, rising with the points; null until a Training Admin enters it. Every point of a published
 * edition's scale has one, unless the edition was published before numbers existed.
 */
export type GradePoint = {
  position: number
  label: string
  description: string
  number: number | null
}

/** A task as a lesson plan points at it. `number` comes from the tree, e.g. "2.3.1". */
export type TaskRef = { id: string; number: string; name: string }

/**
 * A task as one lesson plan teaches it (decision 0065): whether a student must reach the minimum
 * on it to advance, the task's knowledge and skill statements as the catalogue task has them
 * (0066; empty when unset), and the teacher notes. What a teacher grades is not decided yet.
 */
export type LessonPlanTask = {
  id: string
  task: TaskRef
  required: boolean
  statements: { knowledge: string; skill: string }
  teacherNotes: string
}

/**
 * A chart, video or other link a lesson plan offers (decision 0067). `note` is for the teacher
 * only, whatever `teacherOnly` says (decision 0074); empty when unset.
 */
export type LessonPlanResource = {
  id: string
  title: string
  url: string
  teacherOnly: boolean
  note: string
}

/** One thing that happens in a scenario, tagged with the difficulty it first appears at (decision 0070). */
export type ScenarioEvent = {
  id: string
  difficulty: 'easy' | 'medium' | 'hard'
  /** Such as AAL1423; empty when unset. */
  callsign: string
  /** Such as A321; empty when unset. */
  aircraftType: string
  description: string
  /**
   * The id of one of the scenario's `aircraft`, or null when made by hand. May name one that is
   * `removed`, or none of them.
   */
  aircraft: string | null
  /**
   * The author's flight plan details, for the teacher: only on an event tied to an aircraft whose
   * own `flightPlan` is null, and only when `rules` is set; otherwise null.
   */
  flightPlan: EventFlightPlan | null
}

/** What the teacher, as remote pilot operator, says on the radio for an aircraft with no flight plan. */
export type EventFlightPlan = {
  /** `ifr`: asked for in the air. */
  rules: 'vfr' | 'ifr'
  /** Such as KLAF, or a direction of flight ("northbound"); '' when unset. */
  destination: string
  /** In feet; null when unset. */
  altitude: number | null
  /** '' when unset. */
  route: string
  /** '' when unset. */
  remarks: string
}

/**
 * One aircraft of an ATCTrainer scenario (decision 0081), as every read serves it
 * (`src/atctrainer/aircraft.ts`): one type, so this document's copy and ICT's can't drift.
 */
export type ScenarioAircraft = ServedAircraft

export type Scenario = {
  id: string
  name: string
  /**
   * vNAS's FAA code for the primary airport of the ATCTrainer scenario it picks, such as "HUF"; ''
   * when vNAS names none. A scenario with no pick keeps what was typed.
   */
  airport: string
  /**
   * The position's vNAS id, the `id` of one of the catalogue's `positions` (decisions 0060, 0073).
   * Look it up there: its callsign is what pilots, VATUSA and VATSIM use, its short name what
   * controllers see. A position vNAS has since dropped is still named, and is retired there.
   */
  studentPosition: string
  /** As `studentPosition`. */
  teacherPosition: string
  /** For the teacher; empty when unset. */
  description: string
  /** Every event, in the scenario's order. Harder difficulties keep what easier ones have. */
  events: ScenarioEvent[]
  /** Always ''. Kept until the library and training-tools have dropped it. */
  atctrainer: string
  /** The ATCTrainer scenario's vNAS id; '' with no pick. */
  vnasId: string
  /** True when vNAS no longer lists the pick. */
  removedFromVnas: boolean
  /**
   * For the teacher, never a student: every aircraft of the pick, vNAS's order, removed ones last;
   * [] with no pick.
   */
  aircraft: ScenarioAircraft[]
  retired: boolean
}

export type LessonPlan = {
  id: string
  code: string
  title: string
  description: string
  /**
   * The rich-text body as Lexical's JSON, drawn by `@indy-center/svelte`'s `RichText`; null when
   * the plan has none. Its blocks are that package's. Linked records (an internal link's lesson
   * plan, an upload, a citation's source) are filled in with only the fields the page draws:
   * `BODY_POPULATE` in `rich-text.ts` lists them.
   */
  body: SerializedEditorState | null
  /**
   * The rich-text body as HTML, written in the CMS. Images point at the public media store.
   * Dropped once the library draws `body`.
   */
  bodyHtml: string
  /** Minutes. */
  time: number | null
  isExam: boolean
  /**
   * Where the plan can be taught, in the order classroom, live, sweatbox; [] when it names none,
   * which readers treat as all three.
   */
  locations: ('classroom' | 'live' | 'sweatbox')[]
  minimum: GradePoint | null
  /** In the lesson plan's order. */
  tasks: LessonPlanTask[]
  /** In the lesson plan's order. Students see them too unless `teacherOnly` (decision 0067). */
  resources: LessonPlanResource[]
  /**
   * The lesson outline (0077, 0078): its top-level outline items in order; [] when there is none.
   * Items nest at most three levels deep. Teacher notes are for teachers only.
   */
  outline: OutlineItem[]
  scenarios: Scenario[]
}

export type OutlineItem = {
  /** The item's row id. */
  id: string
  title: string
  /** Plain multi-line text as stored; '' when unset. */
  body: string
  /** '' when unset. */
  teacherNote: string
  /** Ids of rows in this lesson plan's `resources`, in pick order. */
  resources: string[]
  /** In order; [] when none, and always [] at the third level. */
  items: OutlineItem[]
}

export type Module = { id: string; title: string; description: string; lessonPlans: LessonPlan[] }

export type PositionType = 'DEL' | 'GND' | 'TWR' | 'APP' | 'DEP' | 'CTR' | 'FSS'

export type CourseVersionDocument = {
  /** The course, with what a student must do before enrolling and what it involves (0054). */
  course: {
    id: string
    code: string
    title: string
    authors: string[]
    prerequisitesNote: string
    /** Hours counted across all the listed position types together; null when none is asked. */
    consolidation: { hours: number; positionTypes: PositionType[] } | null
    /** The rating exam the course ends in; null when it ends in none (0059). */
    ratingExam: 'S1' | 'S2' | 'S3' | 'C1' | null
    /** The VATUSA Academy exam a student passes before training. */
    academyExam: 'S2' | 'S3' | 'C1' | null
    /**
     * The course's override if set, otherwise worked out from its live edition: one week per
     * lesson plan of that edition, and 20% more rounded up (0058). Null with neither.
     */
    estimatedWeeks: { min: number; max: number } | null
    /** An https link. */
    moodleUrl: string | null
    /**
     * Credential codes a student holds before enrolling. Every row must be met; a row is met by
     * holding any one of its credentials. Retired credentials stay named.
     */
    prerequisites: { anyOf: string[] }[]
    /** The code of the credential finishing the course earns; no other course issues it. */
    credentialIssued: string | null
  }
  version: {
    id: string
    number: number
    status: 'draft' | 'published'
    description: string
    /** Minutes. */
    time: number | null
    /** What a student must do to finish this edition. */
    completionStandard: string
    updatedAt: string
  }
  scale: { id: string; name: string; points: GradePoint[] } | null
  defaultMinimum: GradePoint | null
  modules: Module[]
}

export type Framework = { id: string; name: string; edition: string }

export type Competency = {
  id: string
  frameworkId: string
  sourceId: string
  title: string
  /** Empty for a heading, which cannot be mapped to. */
  text: string
  parentId: string | null
  sourceReference: string
  rubricTheory: string
  rubricPractical: string
  /** For a USA competency, the GCAP code VATUSA pairs it with. */
  pairedGcapCode: string
}

/** An outside document tasks cite (decision 0053). */
export type Source = {
  id: string
  name: string
  edition: string
  /** An https link. */
  url: string
}

/** A VATSIM controller rating that can bring a certification with it on arrival. */
export type ArrivalRating = 'S1' | 'S2' | 'S3' | 'C1' | 'C3' | 'I1' | 'I3'

/** A certification or endorsement Indy issues (decision 0054). */
export type Credential = {
  id: string
  /** Such as `S-GC` or `T2-CTR`. */
  code: string
  kind: CredentialKind
  name: string
  description: string
  /** A certification's place on the ladder, higher above lower; null for an endorsement. */
  rank: number | null
  /** The ratings that grant a certification on arrival; empty for an endorsement. */
  grantedOnArrival: ArrivalRating[]
  /** No longer issued, though records may still name it. */
  retired: boolean
}

/**
 * One of ZID's positions, as the public route serves it (`src/public/positions.ts`): one type,
 * so the catalogue's copy and the public one can't drift.
 */
export type CataloguePosition = PublicPosition

export type CatalogueTask = {
  id: string
  number: string
  name: string
  description: string
  /** What a controller must know to perform the task; empty when unset. */
  knowledgeStatement: string
  /** What a controller must be able to do to perform the task; empty when unset. */
  skillStatement: string
  parentId: string | null
  retired: boolean
  /**
   * Every competency the task is mapped to, its own and those inherited from tasks above it.
   * `fromTaskId` is the task the mapping is written on: this task's id, or an ancestor's.
   */
  mappings: { competencyId: string; fromTaskId: string }[]
  /** `url` is the citation's own link, used in place of its source's; null when it has none. */
  citations: { sourceId: string; place: string; title: string | null; url: string | null }[]
}

export type Catalogue = {
  frameworks: Framework[]
  competencies: Competency[]
  sources: Source[]
  /** Certifications by rank, then endorsements by code, retired ones included. */
  credentials: Credential[]
  /** ZID's positions by callsign, retired ones included. */
  positions: CataloguePosition[]
  /** In tree order: each task follows its parent, siblings in their order. */
  tasks: CatalogueTask[]
}
