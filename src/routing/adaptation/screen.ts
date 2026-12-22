import type { Payload } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { mayActAs, type RoleHolder } from '@/cms-admin'
import type { User } from '@/payload-types'
import { ROUTING_EDITOR } from '@/routing/access'
import { ADAPTATION_FILES, ADAPTATION_UPLOAD_PATH, type AdaptationFileKey } from './form'

/** A file's release as the `adaptation-data` Global holds it, for the screen to show. */
export type CurrentRelease = {
  key: AdaptationFileKey
  name: string
  version: string | null
  date: string | null
  /** When it was last uploaded, as an ISO time; null if it never has been. */
  uploadedAt: string | null
  /** The email of the account that uploaded it, if that account is still there. */
  uploadedBy: string | null
}

/** Where the person opening the screen is sent instead, or what the screen shows them. */
export type ScreenOpening = { redirect: string } | { releases: CurrentRelease[] }

/**
 * Opening the adaptation upload screen (routing decision 0004): someone not signed in is sent to
 * sign in and back; anyone signed in who isn't a routing editor or the CMS admin to the admin's
 * own "not allowed" page; a routing editor gets the current release of each file the screen
 * takes. The endpoints refuse the same people again.
 */
export async function openAdaptationUpload(
  payload: Payload,
  user: RoleHolder,
): Promise<ScreenOpening> {
  const { routes, admin } = payload.config
  if (!user) {
    const back = formatAdminURL({ adminRoute: routes.admin, path: ADAPTATION_UPLOAD_PATH })
    return {
      redirect: formatAdminURL({
        adminRoute: routes.admin,
        path: `${admin.routes.login}?redirect=${encodeURIComponent(back)}`,
      }),
    }
  }
  if (!mayActAs(user, ROUTING_EDITOR)) {
    return {
      redirect: formatAdminURL({ adminRoute: routes.admin, path: admin.routes.unauthorized }),
    }
  }

  // Read below access only so the uploader's email shows: a routing editor may read the Global,
  // checked above, but not other accounts.
  const data = await payload.findGlobal({ slug: 'adaptation-data', depth: 1 })
  return {
    releases: ADAPTATION_FILES.map(({ key, name }) => {
      const group = data[key]
      const by = group?.uploadedBy
      return {
        key,
        name,
        version: group?.releaseVersion || null,
        date: group?.releaseDate || null,
        uploadedAt: group?.uploadedAt ?? null,
        uploadedBy: by && typeof by === 'object' ? (by as User).email : null,
      }
    }),
  }
}
