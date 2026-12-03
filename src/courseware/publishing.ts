import { ValidationError, type PayloadRequest } from 'payload'
import type { CourseVersion, Scenario } from '@/payload-types'
import { idOf } from './ids'
import { inScale } from './minimums'
import { hasUnnumberedPoint } from './scale-numbers'
import { loadTaskTree } from './task-tree'

const refuse = (path: string, messages: string[]): never => {
  throw new ValidationError({ errors: messages.map((message) => ({ path, message })) })
}

/**
 * The only lock on a published course version (decision 0055): it stays published, and its grading
 * scale cannot be swapped, because grades are stored as a point's position on it. Everything else
 * stays editable; who may change its structure is a permission (`structure.ts`).
 */
export function refuseScaleChange(
  data: Partial<CourseVersion>,
  originalDoc: CourseVersion | undefined,
): void {
  if (originalDoc?.status !== 'published') return
  if (data.status !== 'published') {
    refuse('status', ['A published course version stays published.'])
  }
  if (idOf(data.gradingScale) !== idOf(originalDoc.gradingScale)) {
    refuse('gradingScale', [
      'This edition is published, so its grading scale cannot change: grades already given are points on it.',
    ])
  }
}

/**
 * The publishing check (decision 0034): the version names a scale, with a number on every point
 * (training-app decision 0047); every lesson plan has a code, a
 * title, a minimum, and at least one task (0065); nothing it uses is retired. Unmapped tasks do
 * not block (0020). Refuses with every fault, each naming its record.
 */
export async function refuseUnpublishable(
  req: PayloadRequest,
  version: Partial<CourseVersion>,
): Promise<void> {
  const faults = await publishingFaults(req, version)
  if (faults.length > 0) refuse('status', faults)
}

/** Every fault the publishing check finds, each once; none when the version may be published. */
export async function publishingFaults(
  req: PayloadRequest,
  version: Partial<CourseVersion>,
): Promise<string[]> {
  const faults: string[] = []
  const scaleId = idOf(version.gradingScale)
  const scale = scaleId
    ? await req.payload.findByID({ collection: 'grading-scales', id: scaleId, depth: 0, req })
    : null
  if (!scale) faults.push('The version names no grading scale.')
  // Grades are averaged by the points' numbers (training-app decision 0047).
  else if (hasUnnumberedPoint(scale.points)) faults.push(`${scale.name} has points with no number.`)
  const points = scale?.points.length ?? 0
  if (scale && !inScale(version.defaultMinimum, points)) {
    faults.push(`The default minimum is not a point on ${scale.name}.`)
  }

  const placed = (version.modules ?? []).flatMap((module) =>
    (module.lessonPlans ?? []).map((plan) => ({ module: module.title, id: idOf(plan)! })),
  )
  if (placed.length === 0) faults.push('The version has no lesson plans in its modules.')

  const [plans, tree] = await Promise.all([
    req.payload.find({
      collection: 'lesson-plans',
      where: { id: { in: placed.map((entry) => entry.id) } },
      pagination: false,
      depth: 0,
      req,
    }),
    loadTaskTree(req),
  ])
  const scenarioIds = plans.docs.flatMap((plan) => (plan.scenarios ?? []).map(idOf))
  const scenarios = await req.payload.find({
    collection: 'scenarios',
    where: { id: { in: scenarioIds } },
    pagination: false,
    depth: 0,
    req,
  })
  const scenariosById = new Map<string, Scenario>(scenarios.docs.map((s) => [s.id, s]))

  for (const { module, id } of placed) {
    const plan = plans.docs.find((candidate) => candidate.id === id)
    if (!plan) continue
    const name = plan.code || (plan.title ? `“${plan.title}”` : `A lesson plan in ${module}`)

    if (!plan.code) faults.push(`${name} has no code.`)
    if (!plan.title) faults.push(`${name} has no title.`)
    // An exam needs no place to be taught.
    if (!plan.isExam && !plan.locations?.length) {
      faults.push(`${name} doesn't say where it can be taught.`)
    }
    if (plan.minimum == null) faults.push(`${name} has no minimum grade.`)
    else if (scale && !inScale(plan.minimum, points)) {
      faults.push(`${name}’s minimum grade is not a point on ${scale.name}.`)
    }
    // Scenarios don't count: every task is on the lesson plan (0065).
    if (!plan.tasks?.length) {
      faults.push(`${plan.code || plan.title ? `Lesson plan ${name}` : name} has no tasks.`)
    }
    for (const row of plan.tasks ?? []) {
      const task = tree.get(idOf(row.task) ?? '')
      if (!task) continue
      if (task.retired) faults.push(`${name} uses the retired task ${task.name}.`)
    }
    for (const offered of plan.scenarios ?? []) {
      const scenario = scenariosById.get(idOf(offered) ?? '')
      if (scenario?.retired) {
        faults.push(`${name} offers the retired scenario ${scenario.name}.`)
      }
    }
  }

  return [...new Set(faults)]
}
