/**
 * What the CMS serves to training-tools: the contract. training-tools keeps a hand-copied type of it
 * in `src/lib/server/cms/teacher-resources.ts`.
 *
 * `GET /api/training/resources`, with training-tools' server credential in `TRAINING_API_TOKEN` as
 * a bearer token, returns the teacher resources every teacher sees on `/teach`.
 *
 * `GET /api/training/optional-courses`, under the same token, returns the optional courses.
 */

export type OptionalCoursesDocument = {
  /** Every course, by title A to Z. */
  courses: {
    title: string
    /** Plain text, to be drawn as text. Null when there is none, or it is blank. */
    description: string | null
    /** Always `https`. */
    url: string
    /**
     * The code of the lowest certification the course is for, retired or not. Null when it is for
     * anyone on the roster. A course whose certification has been deleted is left out.
     */
    minimum: string | null
  }[]
}

export type TeacherResourcesDocument = {
  /** In the Training Admin's order, which is the order they are shown in. Empty when none are set. */
  resources: TeacherResource[]
}

export type TeacherResource = {
  title: string
  /** Plain text, to be drawn as text. Null when there is none, or it is blank. */
  description: string | null
  /** Always `https`. */
  url: string
  newTab: boolean
  icon: TeacherResourceIcon
}

/** mdi icon names; training-tools draws each one. Offered in `./icons`. */
export type TeacherResourceIcon =
  | 'link-variant'
  | 'file-document'
  | 'book-open-variant'
  | 'google-drive'
  | 'table'
  | 'form-select'
  | 'video'
  | 'youtube'
  | 'calendar'
  | 'headset'
  | 'discord'
  | 'map'
  | 'radar'
  | 'airplane'
  | 'school'
  | 'clipboard-text'
  | 'web'
  | 'help-circle'
