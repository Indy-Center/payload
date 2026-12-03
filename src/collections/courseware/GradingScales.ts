import { ValidationError, type CollectionConfig } from 'payload'
import { staffAccess } from '@/courseware/access'
import { rowLabelComponent } from '@/courseware/row-label-component'
import {
  NUMBER_LOCKED,
  NUMBERS_OUT_OF_ORDER,
  numbersInOrder,
  setNumberChanged,
} from '@/courseware/scale-numbers'

type Point = { id?: string | null; number?: number | null }

const refuse = (message: string): never => {
  throw new ValidationError({ errors: [{ path: 'points', message }] })
}

/**
 * The grades a teacher chooses from, lowest first, configured rather than fixed (decision 0028).
 * Each point may carry a number, which grades are averaged by (training-app decision 0047).
 * Once a published course version uses a scale its points cannot be added, removed or reordered,
 * and a number already set cannot change; their wording can still be edited, and an empty number
 * filled in. A changed scale is a new scale.
 */
export const GradingScales: CollectionConfig = {
  slug: 'grading-scales',
  admin: { useAsTitle: 'name', group: 'Training' },
  access: staffAccess,
  hooks: {
    beforeChange: [
      async ({ data, operation, originalDoc, req }) => {
        const beforePoints: Point[] = operation === 'update' ? (originalDoc.points ?? []) : []
        const afterPoints: Point[] | undefined = data.points
        const before = beforePoints.map((point) => point.id)
        const after = (afterPoints ?? []).map((point) => point.id)
        const reshaped = operation === 'update' && before.join() !== after.join()
        const renumbered = afterPoints !== undefined && setNumberChanged(beforePoints, afterPoints)

        if (operation === 'update' && (reshaped || renumbered)) {
          const used = await req.payload.count({
            collection: 'course-versions',
            where: { gradingScale: { equals: originalDoc.id }, status: { equals: 'published' } },
            req,
          })
          if (used.totalDocs > 0) {
            if (reshaped) {
              refuse(
                'A published course version uses this scale, so its points cannot be added, removed or reordered. Edit their wording, or make a new scale.',
              )
            }
            // Reported in place of the order check below, where both fail.
            refuse(NUMBER_LOCKED)
          }
        }
        if (afterPoints !== undefined && !numbersInOrder(afterPoints)) refuse(NUMBERS_OUT_OF_ORDER)
        return data
      },
    ],
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    {
      name: 'points',
      type: 'array',
      required: true,
      minRows: 2,
      admin: {
        components: { RowLabel: rowLabelComponent('point') },
        description: 'Lowest first. A minimum grade is a point’s place here: 1, 2, 3…',
      },
      fields: [
        {
          type: 'row',
          fields: [
            { name: 'label', type: 'text', required: true },
            {
              name: 'number',
              type: 'number',
              admin: {
                step: 1,
                description:
                  'A whole number, 0 or more, higher than the point before. Averages of grades use it. Needed to publish an edition on this scale.',
              },
            },
          ],
        },
        { name: 'description', type: 'textarea' },
      ],
    },
  ],
}
