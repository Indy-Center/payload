import React from 'react'
import { redirect } from 'next/navigation'
import type { AdminViewServerProps, DocumentViewServerProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter } from '@payloadcms/ui'
import { ADAPTATION_UPLOAD_PATH } from '@/routing/adaptation/form'
import type { UploadProgress } from '@/routing/adaptation/progress'
import { openAdaptationUpload, type CurrentRelease } from '@/routing/adaptation/screen'
import type { User } from '@/payload-types'
import { AdaptationUploadForm, AdaptationUploadStepNav } from './AdaptationUploadForm'

/**
 * The adaptation upload screen (routing decision 0004): the release each file was last uploaded
 * from, then the form. For routing editors and the CMS admin; anyone else signed in is sent to
 * the admin's "not allowed" page, and the endpoints refuse them again. A custom admin view has no
 * template or sign-in check of its own, so it adds both.
 */
export async function AdaptationUploadView({
  initPageResult,
  params,
  searchParams,
}: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const opening = await openAdaptationUpload(req.payload, req.user as User | null)
  if ('redirect' in opening) redirect(opening.redirect)

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      searchParams={searchParams}
      user={req.user ?? undefined}
      visibleEntities={visibleEntities}
    >
      <Gutter className="adaptation-upload">
        <AdaptationUploadStepNav />
        <h1>Adaptation upload</h1>
        <Releases releases={opening.releases} />
        <AdaptationUploadForm />
        {opening.lastAttempts.map((attempt) => (
          <LastAttempt
            key={whatWasSent(attempt)}
            attempt={attempt}
            serverStartedAt={opening.serverStartedAt}
          />
        ))}
      </Gutter>
    </DefaultTemplate>
  )
}

/** "2027-01-15 14:05 UTC". */
const shortTime = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`

/**
 * The `adaptation-data` Global as it stands: one row for each of ERAM's shared files and each thing
 * the NASR bundle supplies, then one for each file of the reader's centers.
 */
function Releases({ releases }: { releases: CurrentRelease[] }) {
  return (
    <section className="adaptation-upload__current">
      <h2>Current release</h2>
      <table>
        <thead>
          <tr>
            <th>Data</th>
            <th>Release</th>
            <th>Date</th>
            <th>Uploaded</th>
          </tr>
        </thead>
        <tbody>
          {releases.map(({ key, name, artcc, version, date, uploadedAt, uploadedBy }) => (
            <tr key={`${artcc} ${key}`} data-file={name} data-center={artcc}>
              <th scope="row">
                {artcc && `${artcc} `}
                <code>{name}</code>
              </th>
              {uploadedAt ? (
                <>
                  <td>{version ?? 'Unknown'}</td>
                  <td>{date ?? 'Unknown'}</td>
                  <td>
                    <time>{shortTime(new Date(uploadedAt).toISOString())}</time>
                    {uploadedBy && ` by ${uploadedBy}`}
                  </td>
                </>
              ) : (
                <td colSpan={3}>Not uploaded yet</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** "upload" for the shared files, "ZID upload", or "upload by someone@example.com". */
function whatWasSent({ of, which }: UploadProgress): string {
  if (of.kind === 'center') return `${of.artcc} ${which}`
  if (of.kind === 'sender') return `${which} by ${of.email}`
  return which
}

/**
 * How far a last check or upload got, for finding where one stopped: each step with the time
 * since the start and the server's memory. Shown when the page is loaded, so reload to see it.
 */
function LastAttempt({
  attempt,
  serverStartedAt,
}: {
  attempt: UploadProgress
  serverStartedAt: string
}) {
  const restarted = attempt.serverStartedAt !== serverStartedAt
  return (
    <details className="adaptation-upload__attempt">
      <summary>
        Last {whatWasSent(attempt)}: {shortTime(attempt.startedAt)},{' '}
        {attempt.ended ?? 'never answered'}
        {restarted && '; the server has restarted since'}
      </summary>
      <ol>
        {attempt.steps.map(({ step, afterMs, memoryMb, heapMb }, index) => (
          <li key={index}>
            {step}: {(afterMs / 1000).toFixed(1)} s, {memoryMb} MB ({heapMb} MB heap)
          </li>
        ))}
      </ol>
      {attempt.failure && <pre>{attempt.failure}</pre>}
      <p>Server started {shortTime(serverStartedAt)}.</p>
    </details>
  )
}

/**
 * The `adaptation-data` Global's page, opened from the Routing group: it sends the reader to the
 * upload screen, which shows the same values above its form. Payload's own nav has no place for
 * a link of ours inside a group, so the Global's entry is the link.
 */
export function AdaptationDataRedirect({ initPageResult }: DocumentViewServerProps) {
  const adminRoute = initPageResult.req.payload.config.routes.admin
  redirect(formatAdminURL({ adminRoute, path: ADAPTATION_UPLOAD_PATH }))
}
