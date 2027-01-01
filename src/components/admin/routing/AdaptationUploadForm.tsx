'use client'
import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, useStepNav } from '@payloadcms/ui'
import {
  ADAPTATION_ENDPOINTS,
  ADAPTATION_FILES,
  airportLines,
  NASR_FILES,
  titledReports,
  type AdaptationFileKey,
  type AdaptationReport,
  type DetailsReport,
  type FileReport,
} from '@/routing/adaptation/form'
import { slimZip } from '@/routing/adaptation/slim-zip'
import { LeaveGuard } from '../LeaveGuard'
import { useEndpoint } from '../useEndpoint'

const baseClass = 'adaptation-upload'

/** The breadcrumb: Adaptation upload. */
export function AdaptationUploadStepNav() {
  const { setStepNav } = useStepNav()
  useEffect(() => setStepNav([{ label: 'Adaptation upload' }]), [setStepNav])
  return null
}

/**
 * The NASR bundle as it is sent: a zip of only the files the CMS reads, a quarter of the size,
 * taken from the bundle or from the whole subscription that holds it. Any other file is refused
 * here and not sent: one may be hundreds of MB, more than the server waits for. A file the browser
 * can't read at all goes as it is, for the CMS to say what is wrong with it.
 */
async function bundleToSend(file: File): Promise<File | { refusal: string }> {
  try {
    const slim = await slimZip(file, NASR_FILES)
    if ('refusal' in slim) return slim
    return new File([slim.zip], file.name, { type: 'application/zip' })
  } catch {
    return file
  }
}

/**
 * The upload form (routing decision 0004): one optional input per adaptation file. "Check" reports
 * what an upload would do and writes nothing; "Upload" is offered once a check of the same files
 * has passed, and writes them. The check's report is the confirmation. The files go to the CMS
 * with each request and are not kept.
 */
export function AdaptationUploadForm() {
  const call = useEndpoint()
  const router = useRouter()
  const [files, setFiles] = useState<Partial<Record<AdaptationFileKey, File>>>({})
  const [busy, setBusy] = useState<'check' | 'upload' | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [outcome, setOutcome] = useState<AdaptationReport | null>(null)
  const [filling, setFilling] = useState(false)
  const [filled, setFilled] = useState<DetailsReport | null>(null)

  const send = async (which: 'check' | 'upload') => {
    setBusy(which)
    const form = new FormData()
    for (const { key, name } of ADAPTATION_FILES) {
      const file = files[key]
      const sending = file && key === 'nasr' ? await bundleToSend(file) : file
      if (sending && 'refusal' in sending) {
        // Not the bundle: said here, without sending a file that may be hundreds of MB.
        setOutcome(null)
        setErrors([sending.refusal])
        setBusy(null)
        return
      }
      if (sending) form.append(name, sending)
    }
    setErrors([])
    const answer = await call(ADAPTATION_ENDPOINTS[which], 'post', form)
    if (answer.ok) {
      setOutcome(answer.body as AdaptationReport)
      // The releases above the form are the server's; read them again.
      if (which === 'upload') router.refresh()
    } else {
      if (!answer.unreachable) setOutcome(null)
      setErrors(answer.messages)
    }
    setBusy(null)
  }

  const fill = async () => {
    setFilling(true)
    setErrors([])
    const answer = await call(ADAPTATION_ENDPOINTS.fillDetails, 'post')
    if (answer.ok) setFilled(answer.body as unknown as DetailsReport)
    else setErrors(answer.messages)
    setFilling(false)
  }

  const checked = outcome?.dryRun === true
  const uploaded = outcome?.dryRun === false
  const chosen = Object.values(files).some(Boolean)

  return (
    <div className={`${baseClass}__body`}>
      <LeaveGuard unsaved={chosen && !uploaded} />
      <p className={`${baseClass}__intro`}>
        Choose the files to upload; each is optional. Check shows what an upload would add and
        change; nothing is written until you upload. The files are read and not kept.
      </p>

      <fieldset className={`${baseClass}__group`}>
        <legend>Files</legend>
        {ADAPTATION_FILES.map(({ key, name, accept }) => (
          <label key={key} className={`${baseClass}__file`}>
            <span className={`${baseClass}__label`}>
              <code>{name}</code>
            </span>
            <input
              type="file"
              accept={accept}
              name={name}
              onChange={(event) => {
                const file = event.target.files?.[0]
                setFiles((previous) => ({ ...previous, [key]: file }))
                // Another file makes the last report stale: Upload waits for a fresh check.
                setOutcome(null)
                setErrors([])
              }}
            />
          </label>
        ))}
      </fieldset>

      <div className={`${baseClass}__actions`}>
        <Button
          buttonStyle="secondary"
          margin={false}
          disabled={busy !== null}
          onClick={() => send('check')}
        >
          {busy === 'check' ? 'Checking…' : 'Check'}
        </Button>
        <Button
          buttonStyle="primary"
          margin={false}
          disabled={busy !== null || !checked}
          onClick={() => send('upload')}
        >
          {busy === 'upload' ? 'Uploading…' : 'Upload'}
        </Button>
        {!checked && (
          <span className={`${baseClass}__hint`}>Upload is offered once a check has passed.</span>
        )}
      </div>

      {errors.length > 0 && (
        <div className={`${baseClass}__errors`} role="alert">
          <p>Nothing was written:</p>
          <ul>
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}

      {outcome && <ReportView outcome={outcome} />}

      <div className={`${baseClass}__actions`}>
        <Button
          buttonStyle="secondary"
          margin={false}
          disabled={busy !== null || filling}
          onClick={fill}
        >
          {filling ? 'Filling…' : 'Fill missing details'}
        </Button>
        <span className={`${baseClass}__hint`}>
          Looks up the empty names, states, cities and identifiers of airports in the OurAirports
          list.
        </span>
      </div>
      {filled && (
        <section className={`${baseClass}__report ${baseClass}__report--done`} aria-live="polite">
          <DetailsView details={filled} />
        </section>
      )}
    </div>
  )
}

/** What the OurAirports lookup did: its failure, or how many airports it filled and what it skipped. */
function DetailsView({ details }: { details: DetailsReport }) {
  return (
    <div className={`${baseClass}__file-report`} data-file="details">
      <h3>Airport details</h3>
      {details.message ? (
        <p>{details.message}</p>
      ) : (
        <p>
          Filled {details.filled} {details.filled === 1 ? 'airport' : 'airports'}.{' '}
          {details.missingName} still {details.missingName === 1 ? 'has' : 'have'} no name.
        </p>
      )}
      {details.skipped.length > 0 && (
        <>
          <p>Skipped:</p>
          <ul>
            {details.skipped.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function ReportView({ outcome }: { outcome: AdaptationReport }) {
  const { dryRun, files } = outcome
  return (
    <section
      className={`${baseClass}__report ${baseClass}__report--${dryRun ? 'check' : 'done'}`}
      aria-live="polite"
    >
      <h2>{dryRun ? 'Check: nothing written yet' : 'Uploaded'}</h2>
      {titledReports(files).map(({ title, report }) => (
        <FileReportView key={title} name={title} report={report} dryRun={dryRun} />
      ))}
      {files.nasr && (
        <div className={`${baseClass}__file-report`} data-file="Airports">
          <h3>Airports</h3>
          {airportLines(files.nasr.airports).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {outcome.details && <DetailsView details={outcome.details} />}
    </section>
  )
}

/** One file's part of the report: its release, then what it adds, changes and leaves alone. */
function FileReportView({
  name,
  report,
  dryRun,
}: {
  name: string
  report: FileReport
  dryRun: boolean
}) {
  const { release, records } = report
  const known = [release.version, release.date].filter(Boolean)
  const releaseText = known.length ? `Release ${known.join(', ')}` : 'Release unknown'
  return (
    <div className={`${baseClass}__file-report`} data-file={name}>
      <h3>{name}</h3>
      <p>{releaseText}</p>
      <Codes label="Added" codes={records.added} />
      <Codes label="Changed" codes={records.changed} />
      <Codes label="Unchanged" codes={records.unchanged} />
      {records.removed !== undefined && <Codes label="Removed" codes={records.removed} />}
      {records.editedByHand.length > 0 && (
        <Codes
          label={`Edited by hand, ${dryRun ? 'will be ' : ''}overwritten${records.removed !== undefined ? ' or removed' : ''}`}
          codes={records.editedByHand}
        />
      )}
      {report.airportsCreated && report.airportsCreated.length > 0 && (
        <Codes label="Airports created with no details" codes={report.airportsCreated} />
      )}
      {/* Every record of these two is kept, so they have no count of skipped ones. */}
      {name !== 'ADAR.xml' && name !== 'ADR.xml' && <p>Skipped: {records.skipped}</p>}
      {report.leftOut && (
        <>
          <p>
            Stored, and left out of ICT’s v1 reads:{' '}
            {report.leftOut.reduce((sum, { count }) => sum + count, 0)}
          </p>
          <ul>
            {report.leftOut.map(({ reason, count }) => (
              <li key={reason}>
                {reason}: {count}
              </li>
            ))}
          </ul>
        </>
      )}
      {report.notes && report.notes.length > 0 && (
        <ul>
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A count with the codes it counts. */
function Codes({ label, codes }: { label: string; codes: string[] | number }) {
  const count = typeof codes === 'number' ? codes : codes.length
  return (
    <p className={`${baseClass}__ids`}>
      <span>
        {label}: {count}
      </span>
      {typeof codes !== 'number' && codes.length > 0 && ` (${codes.join(', ')})`}
    </p>
  )
}
