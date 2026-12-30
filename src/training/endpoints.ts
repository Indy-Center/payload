import type { Endpoint, PayloadRequest } from 'payload'
import { hasBearerToken, unauthorized } from '@/bearer-token'
import type { OptionalCoursesDocument, TeacherResourcesDocument } from './document'

/**
 * The teacher resources. Only the Training Admin may read the Global, so this reads past access and
 * decides itself what training-tools gets.
 */
export async function buildTeacherResourcesDocument(
  req: PayloadRequest,
): Promise<TeacherResourcesDocument> {
  const global = await req.payload.findGlobal({
    slug: 'teacher-resources',
    depth: 0,
    overrideAccess: true,
    req,
  })
  return {
    resources: (global.resources ?? []).map(({ title, description, url, newTab, icon }) => ({
      title,
      description: description?.trim() ? description : null,
      url,
      // A checkbox may be stored empty; empty means its default, on.
      newTab: newTab ?? true,
      icon,
    })),
  }
}

/** The optional courses, read past access as the teacher resources are. */
export async function buildOptionalCoursesDocument(
  req: PayloadRequest,
): Promise<OptionalCoursesDocument> {
  const { docs } = await req.payload.find({
    collection: 'optional-courses',
    depth: 1,
    pagination: false,
    overrideAccess: true,
    req,
  })
  const courses = docs.flatMap(({ title, description, url, minimum, minimumSet }) => {
    const code = typeof minimum === 'object' ? (minimum?.code ?? null) : null
    // A course meant for some whose certification is gone is shown to nobody, not to all.
    if (code === null && (minimum || minimumSet)) return []
    return [{ title, description: description?.trim() ? description : null, url, minimum: code }]
  })
  return { courses: courses.sort((a, b) => a.title.localeCompare(b.title, 'en')) }
}

export const trainingEndpoints: Endpoint[] = [
  {
    path: '/training/optional-courses',
    method: 'get',
    handler: async (req) => {
      if (!hasBearerToken(req, process.env.TRAINING_API_TOKEN)) return unauthorized()
      return Response.json(await buildOptionalCoursesDocument(req))
    },
  },
  {
    path: '/training/resources',
    method: 'get',
    handler: async (req) => {
      if (!hasBearerToken(req, process.env.TRAINING_API_TOKEN)) return unauthorized()
      return Response.json(await buildTeacherResourcesDocument(req))
    },
  },
]
