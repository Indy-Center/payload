import type { CollectionConfig, FilterOptions, Where } from 'payload'
import { lessonPlanAccess } from '@/courseware/access'
import { COPYING_EDITION } from '@/courseware/edition-actions'
import { idOf } from '@/courseware/ids'
import {
  dropUnknownPicks,
  noteSourceResourceIds,
  outlineItemsField,
  refuseItemsTooDeep,
  remapPicks,
  takeSourceResourceIds,
} from '@/courseware/lesson-outline'
import { LOCATIONS } from '@/courseware/locations'
import { refuseMinimumOffScale } from '@/courseware/minimums'
import { placeLessonPlan } from '@/courseware/outline'
import { lessonPlanBodyEditor } from '@/courseware/rich-text'
import { ROWS_AS_SENT } from '@/courseware/lesson-plan-tasks'
import { rowLabelComponent } from '@/courseware/row-label-component'
import { refuseAuthorsLessonPlanStructure } from '@/courseware/structure'
import { expandTaskRows, pickableTask } from '@/courseware/task-rows'

/**
 * A lesson plan offers only its own course's scenarios, and the picker leaves out retired ones
 * other than those already offered.
 */
const ownCourseScenarios: FilterOptions = async ({ data, siblingData, req }) => {
  const versionId = idOf(data?.courseVersion)
  if (!versionId) return false
  const version = await req.payload.findByID({
    collection: 'course-versions',
    id: versionId,
    depth: 0,
    req,
  })
  const offered = ((siblingData as { scenarios?: unknown[] })?.scenarios ?? [])
    .map((scenario) => idOf(scenario as string))
    .filter((id): id is string => id !== null)
  const where: Where = {
    and: [
      { course: { equals: idOf(version.course) } },
      { or: [{ retired: { not_equals: true } }, { id: { in: offered } }] },
    ],
  }
  return where
}

export const LessonPlans: CollectionConfig = {
  slug: 'lesson-plans',
  admin: {
    useAsTitle: 'code',
    defaultColumns: ['code', 'title', 'courseVersion'],
    // Out of the nav: lesson plans are reached from their edition on the course's page (0056).
    // The collection's pages still open by link.
    group: false,
    components: {
      views: {
        // The lesson plan's tasks as a grid, with "Add tasks" (src/components/admin).
        edit: {
          grid: {
            path: '/grid',
            Component: '/components/admin/LessonPlanGridView#LessonPlanGridView',
            tab: { label: 'Edit as grid', href: '/grid' },
          },
        },
      },
    },
  },
  access: lessonPlanAccess,
  hooks: {
    beforeValidate: [({ data }) => refuseItemsTooDeep(data?.lessonOutline)],
    beforeChange: [
      async ({ context, data, operation, originalDoc, req }) => {
        // Taken on every save, so none is left for a later one in the same request.
        const sourceResourceIds = takeSourceResourceIds(context)
        await refuseAuthorsLessonPlanStructure(
          req,
          data,
          operation === 'update' ? originalDoc : null,
        )
        // A duplicate's resource rows have new ids, which its picks don't name yet.
        if (operation === 'create' && sourceResourceIds) {
          data.lessonOutline = remapPicks(data.lessonOutline, sourceResourceIds, data.resources)
        }
        // Whatever removed the resource, the outline's picks of it go quietly (0078).
        data.lessonOutline = dropUnknownPicks(
          data.lessonOutline,
          data.resources === undefined ? originalDoc?.resources : data.resources,
        )
        // A copy made by starting an edition keeps the plan as it was: its minimum, even an empty
        // one, and its rows exactly, retired tasks included.
        if (context[COPYING_EDITION]) return data
        const versionId = idOf(data.courseVersion ?? originalDoc?.courseVersion)
        const version = versionId
          ? await req.payload.findByID({
              collection: 'course-versions',
              id: versionId,
              depth: 0,
              // An edition that doesn't exist is the relationship field's own error to report.
              disableErrors: true,
              req,
            })
          : null
        if (operation === 'create' && data.minimum == null && version) {
          data.minimum = version.defaultMinimum ?? null
        }
        await refuseMinimumOffScale(
          req,
          'minimum',
          'minimum' in data ? data.minimum : originalDoc?.minimum,
          version?.gradingScale,
        )
        data.tasks = await expandTaskRows(
          req,
          data.tasks,
          originalDoc?.tasks,
          'tasks',
          { teacherNotes: '', required: true },
          { expand: !context[ROWS_AS_SENT] },
        )
        return data
      },
    ],
    afterChange: [
      // A save that names a module puts the plan last in it, and one naming none ('') takes it out
      // of the outline; without `module` the outline is left alone. Either is a save of the
      // edition in this save's transaction, so a refusal undoes both.
      async ({ context, data, doc, req }) => {
        if (context[COPYING_EDITION] || data.module == null) return doc
        await placeLessonPlan(req, doc, data.module || null)
        return doc
      },
    ],
  },
  fields: [
    {
      name: 'courseVersion',
      type: 'relationship',
      relationTo: 'course-versions',
      label: 'Edition',
      required: true,
      index: true,
      admin: {
        // Fixed text ("S-GC edition 3") once the plan has an edition, which adding it from its
        // edition's module sets. A plan started from its own list picks one here.
        components: { Field: '/components/admin/courses/LessonPlanEdition#LessonPlanEdition' },
      },
    },
    {
      // The module the plan sits in. Not stored on the plan: the edition's outline holds it
      // (`modules[].lessonPlans`), and a save that names one moves the plan there (afterChange).
      // Read back it is empty; the field's component shows where the plan is.
      name: 'module',
      type: 'text',
      virtual: true,
      admin: {
        readOnly: false,
        components: { Field: '/components/admin/courses/LessonPlanModule#LessonPlanModule' },
      },
    },
    { name: 'code', type: 'text', admin: { description: 'Such as S-GC-3.' } },
    { name: 'title', type: 'text' },
    { name: 'description', type: 'textarea' },
    {
      name: 'body',
      type: 'richText',
      editor: lessonPlanBodyEditor,
    },
    { name: 'time', type: 'number', min: 0, admin: { description: 'Minutes.' } },
    { name: 'isExam', label: 'Exam', type: 'checkbox', defaultValue: false },
    {
      // Structure, like the minimum: a course author can't change it in a published edition
      // (`lessonPlanStructure`). Plans from before it existed have none.
      name: 'locations',
      label: 'Where it can be taught',
      type: 'select',
      hasMany: true,
      options: LOCATIONS.map(({ value, label }) => ({ value, label })),
      admin: {
        description:
          'Any of these. Needed to publish an edition, except for an exam. A plan with none can be taught anywhere.',
      },
    },
    {
      name: 'minimum',
      label: 'Minimum grade',
      type: 'number',
      min: 1,
      admin: {
        description:
          'The point on the version’s scale, counted from 1. Starts from the version’s default.',
      },
    },
    {
      name: 'taskLinks',
      type: 'ui',
      admin: {
        components: { Field: '/components/admin/LessonPlanTaskLinks#LessonPlanTaskLinks' },
        disableListColumn: true,
      },
    },
    {
      // Shown and edited only on the "Edit as grid" tab, not in this form: a save of the form
      // sends no tasks, so it leaves them as they are. A save through the API that adds a task
      // with tasks beneath it adds a row for each of them.
      name: 'tasks',
      type: 'array',
      labels: { singular: 'Task', plural: 'Tasks' },
      admin: { disabled: true },
      fields: [
        {
          name: 'task',
          type: 'relationship',
          relationTo: 'tasks',
          required: true,
          filterOptions: pickableTask,
        },
        {
          name: 'required',
          type: 'checkbox',
          defaultValue: true,
          admin: { description: 'A student must reach the minimum on it to advance.' },
        },
        {
          name: 'teacherNotes',
          type: 'textarea',
          admin: { description: 'Shown only to teachers: the prompt to ask.' },
        },
      ],
    },
    {
      // Wording, not structure: a course author changes them in a published edition (0055).
      name: 'resources',
      label: 'Resources',
      type: 'array',
      labels: { singular: 'Resource', plural: 'Resources' },
      hooks: { beforeDuplicate: [noteSourceResourceIds] },
      admin: {
        description: 'A chart or a video for this lesson. Students see them unless teacher-only.',
        components: { RowLabel: rowLabelComponent('resource') },
      },
      fields: [
        { name: 'title', type: 'text', required: true },
        {
          name: 'url',
          label: 'Link',
          type: 'text',
          required: true,
          validate: (value: string | null | undefined) =>
            (typeof value === 'string' && value.startsWith('https://')) ||
            'A resource’s link must start with https://.',
        },
        {
          name: 'teacherOnly',
          label: 'Teacher only',
          type: 'checkbox',
          defaultValue: false,
        },
        {
          // Wording like the rest of the row (0074): `lessonPlanStructure` in
          // `src/courseware/structure.ts` leaves resources out, so a course author edits it
          // in a published edition (0055).
          name: 'note',
          label: 'Note',
          type: 'textarea',
          admin: { description: 'For the teacher only, even when students see the resource.' },
        },
      ],
    },
    // Wording, as resources are: a course author changes all of it in a published edition (0078).
    outlineItemsField({ name: 'lessonOutline', label: 'Outline' }),
    {
      name: 'scenarios',
      label: 'Scenarios offered',
      type: 'relationship',
      relationTo: 'scenarios',
      hasMany: true,
      filterOptions: ownCourseScenarios,
      admin: { description: 'Scenarios of this course the teacher may choose from.' },
    },
  ],
}
