'use client'
import React, { useEffect, useRef, useState } from 'react'
import {
  Button,
  useConfig,
  useDocumentInfo,
  useField,
  useForm,
  useFormFields,
} from '@payloadcms/ui'
import type { UIFieldClientComponent } from 'payload'
import type { AtctrainerAircraft } from '@/atctrainer/aircraft'
import { takenFromAircraft } from '@/courseware/event-aircraft'
import { suggestedScenario } from '@/courseware/link-suggestions'
import { AircraftTable } from '../atctrainer/AircraftTable'
import { usePickedScenario, type PickedScenario } from './usePickedAircraft'

/** Above a scenario's form, once vNAS has dropped its pick. */
export function RemovedPickNote() {
  const pick = usePickedScenario()
  if (typeof pick === 'string' || !pick.removed) return null
  return (
    <p className="removed-pick-note">
      This scenario was removed from ATCTrainer on vNAS. It keeps its last name, airport and
      aircraft until it is retired or linked to another.
    </p>
  )
}

/**
 * Under a scenario's pick: the ATCTrainer scenario of its name to link to, where it has no pick or a
 * removed one, and what the pick holds, with "Add event" on each aircraft. The buttons fill the
 * form; nothing is stored until the author saves.
 */
export const ScenarioPick: UIFieldClientComponent = ({ path }) => {
  useNewEventsAskedFor(path)
  const pick = usePickedScenario()
  const { hasSavePermission } = useDocumentInfo()
  const { disabled } = useForm()
  const mayEdit = hasSavePermission === true && !disabled
  const unlinked = pick === 'none' || (typeof pick === 'object' && pick.removed)

  return (
    <div className="field-type scenario-pick">
      {unlinked && mayEdit && <LinkToScenario />}
      {pick === 'none' && <p>Pick an ATCTrainer scenario to see its aircraft.</p>}
      {pick === 'reading' && <p>Loading…</p>}
      {pick === 'failed' && (
        <p role="alert">The ATCTrainer scenario could not be read. Reload the page to try again.</p>
      )}
      {typeof pick === 'object' && <Picked pick={pick} mayEdit={mayEdit} />}
    </div>
  )
}

/**
 * Has the form ask the server for every new event's fields. Payload's form counts whatever it holds
 * when an answer arrives as asked about, so an event added just before an answer to an earlier
 * request was never asked for, and stayed a grey row until the next edit.
 *
 * While an event waits, the panel's own field is without its `valid`, which nothing else reads and
 * every answer sets. Set while an event still waits, it was an earlier request's answer: taking it
 * away again is a change, which the form asks about.
 */
function useNewEventsAskedFor(panelPath: string) {
  const { dispatchFields } = useForm()
  const waiting = useFormFields(([fields]) =>
    Boolean(fields.events?.rows?.some(({ isLoading }) => isLoading)),
  )
  // The whole field: `valid` alone can be taken away and set again between two renders.
  const panel = useFormFields(([fields]) => fields[panelPath])

  useEffect(() => {
    if (waiting && panel?.valid !== undefined)
      dispatchFields({ type: 'UPDATE', path: panelPath, valid: undefined })
  }, [waiting, panel, panelPath, dispatchFields])
}

type Listed = { id: string; name: string; removed?: boolean | null }

/** "Link to <name>", when exactly one ATCTrainer scenario vNAS still lists has this one's name. */
function LinkToScenario() {
  const { config } = useConfig()
  const name = useFormFields(([fields]) => fields.name?.value) as string | null | undefined
  const { setValue } = useField<string | null>({ path: 'atctrainerScenario' })
  const [listed, setListed] = useState<Listed[]>([])
  const url = `${config.serverURL}${config.routes.api}/atctrainer-scenarios?where[removed][not_equals]=true&select[name]=true&select[removed]=true&depth=0&pagination=false`
  const named = Boolean(name?.trim())

  useEffect(() => {
    if (!named) return
    const controller = new AbortController()
    fetch(url, { credentials: 'include', signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<{ docs: Listed[] }>) : null))
      .then((body) => body && setListed(body.docs))
      .catch(() => {
        // Left, or the CMS could not be reached: nothing is suggested, and the picker still works.
      })
    return () => controller.abort()
  }, [url, named])

  const suggested = suggestedScenario(name, listed)
  if (!suggested) return null
  return (
    <Button
      buttonStyle="secondary"
      size="small"
      margin={false}
      onClick={() => setValue(suggested.id)}
    >
      Link to {suggested.name}
    </Button>
  )
}

function Picked({ pick, mayEdit }: { pick: PickedScenario; mayEdit: boolean }) {
  const { panel, addEvent } = useAddEvent()
  return (
    <div ref={panel}>
      <dl className="scenario-pick__facts">
        <div>
          <dt>Airport</dt>
          <dd>{pick.airportCode || '—'}</dd>
        </div>
        <div>
          <dt>Student position</dt>
          <dd>{pick.studentPosition ?? '—'}</dd>
        </div>
      </dl>
      <AircraftTable
        aircraft={pick.aircraft}
        action={
          mayEdit
            ? (one) => (
                <Button
                  buttonStyle="secondary"
                  size="small"
                  margin={false}
                  aria-label={`Add event: ${one.callsign}`}
                  onClick={() => addEvent(one)}
                >
                  Add event
                </Button>
              )
            : undefined
        }
      />
    </div>
  )
}

/**
 * Appends an event tied to an aircraft and scrolls to it, as Payload's own "Add" does, for the author
 * to describe.
 */
function useAddEvent() {
  const { addFieldRow } = useForm()
  const rows = useFormFields(([fields]) => fields.events?.rows)
  const panel = useRef<HTMLDivElement>(null)
  const added = useRef<number | null>(null)

  useEffect(() => {
    const at = added.current
    if (at === null || !rows?.[at]) return
    // Again once the server has filled the row: the ones above may have been drawn since.
    if (!rows[at].isLoading) added.current = null
    // Within this form: the page behind a drawer may have fields of the same ids.
    const row = panel.current?.closest('form')?.querySelector(`#events-row-${at}`)
    row?.scrollIntoView({ block: 'center' })
  }, [rows])

  const addEvent = (one: AtctrainerAircraft) => {
    const at = rows?.length ?? 0
    const taken = Object.entries({ aircraft: one.vnasId, ...takenFromAircraft(one) })
    added.current = at
    addFieldRow({
      path: 'events',
      schemaPath: 'scenarios.events',
      rowIndex: at,
      subFieldState: Object.fromEntries(
        taken.map(([name, value]) => [name, { value, initialValue: value, valid: true }]),
      ),
    })
  }

  return { panel, addEvent }
}
