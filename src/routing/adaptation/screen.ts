import type { Payload } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { mayActAs } from '@/cms-admin'
import type { AdaptationDatum, User } from '@/payload-types'
import { centersKept, ROUTING_EDITOR } from '@/routing/access'
import {
  ADAPTATION_UPLOAD_PATH,
  CENTER_FILES,
  RELEASES,
  type CenterFileKey,
  type ReleaseKey,
} from './form'
import { lastAttempts, serverStartedAt, type UploadProgress } from './progress'

/**
 * The release of one of ERAM's files, or of one thing the NASR bundle supplies, as the
 * `adaptation-data` Global holds it, for the screen to show.
 */
export type CurrentRelease = {
  key: ReleaseKey | CenterFileKey
  name: string
  /** Whose the file is; null for one every center shares. */
  artcc: string | null
  version: string | null
  date: string | null
  /** When it was last uploaded, as an ISO time; null if it never has been. */
  uploadedAt: string | null
  /** The email of the account that uploaded it, if that account is still there. */
  uploadedBy: string | null
}

/** Where the person opening the screen is sent instead, or what the screen shows them. */
export type ScreenOpening =
  | { redirect: string }
  | {
      releases: CurrentRelease[]
      /** How far the last checks and uploads got, newest first, and when this server started. */
      lastAttempts: UploadProgress[]
      serverStartedAt: string
    }

const shown = (stored: AdaptationDatum['airport']) => {
  const by = stored?.uploadedBy
  return {
    version: stored?.releaseVersion || null,
    date: stored?.releaseDate || null,
    uploadedAt: stored?.uploadedAt ?? null,
    uploadedBy: by && typeof by === 'object' ? by.email : null,
  }
}

/**
 * What every center shares, then the files of each center the person keeps. The CMS admin keeps them
 * all, and sees each that has uploaded one.
 */
function releasesFor(user: User, data: AdaptationDatum): CurrentRelease[] {
  const entries = data.centerReleases ?? []
  const kept = centersKept(user)
  const centers =
    kept === 'all' ? [...(user.artccs ?? []), ...entries.map(({ artcc }) => artcc)] : kept
  return [
    ...RELEASES.map(({ key, name }) => ({ key, name, artcc: null, ...shown(data[key]) })),
    ...[...new Set(centers)].sort().flatMap((artcc) =>
      CENTER_FILES.map(({ key, name }) => ({
        key,
        name,
        artcc,
        ...shown(entries.find((entry) => entry.artcc === artcc && entry.file === key)),
      })),
    ),
  ]
}

/**
 * Opening the adaptation upload screen (routing decision 0004): someone not signed in is sent to
 * sign in and back; anyone signed in who isn't a routing editor or the CMS admin to the admin's
 * own "not allowed" page; a routing editor gets the current release of each of `RELEASES` and of
 * their own centers' files, and the last attempts that are theirs to see. The endpoints refuse the
 * same people again.
 */
export async function openAdaptationUpload(
  payload: Payload,
  user: User | null,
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
    lastAttempts: await lastAttempts(payload, user),
    serverStartedAt: serverStartedAt(),
    releases: releasesFor(user, data),
  }
}
