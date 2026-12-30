// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UIFieldServerProps } from 'payload'
import { describe, expect, it } from 'vitest'
import type { AtctrainerAircraft, AtctrainerFlightPlan } from '@/atctrainer/aircraft'
import { AircraftTable } from '@/components/admin/atctrainer/AircraftTable'
import { ScenarioAircraft } from '@/components/admin/atctrainer/ScenarioAircraft'

/** The aircraft table: what each column says for each kind of aircraft. All of it invented. */

const flightPlan: AtctrainerFlightPlan = {
  rules: 'IFR',
  departure: 'KCMH',
  destination: 'KSDF',
  cruiseAltitude: 24000,
  cruiseSpeed: 400,
  route: 'MADEE UPPPP',
  remarks: 'INVENTED',
  aircraftType: 'B738/L',
}

const aircraft = (
  callsign: string,
  data: Partial<AtctrainerAircraft> = {},
): AtctrainerAircraft => ({
  vnasId: `made-up-${callsign}`,
  callsign,
  aircraftType: 'B738',
  difficulty: 'easy',
  start: { type: 'Parking', parking: 'SPOT 901' },
  presetCommands: [],
  flightPlan,
  removed: false,
  ...data,
})

const page = (element: React.ReactElement) => {
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(element)
  return container
}
const table = (rows: AtctrainerAircraft[]) => page(createElement(AircraftTable, { aircraft: rows }))
/** Each row's cells, as read. */
const cells = (container: HTMLElement) =>
  [...container.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
  )

describe('the aircraft table', () => {
  it('shows an aircraft with its flight plan', () => {
    const shown = table([aircraft('QQQ101')])
    expect([...shown.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'Callsign',
      'Type',
      'Difficulty',
      'Start',
      'Rules',
      'From and to',
      'Cruise altitude',
      'Route',
    ])
    expect(cells(shown)).toEqual([
      [
        'QQQ101',
        'B738',
        'Easy',
        'Parking SPOT 901',
        'IFR',
        'KCMH to KSDF',
        '24,000',
        'MADEE UPPPP',
      ],
    ])
  })

  it('says where each kind of start is', () => {
    const starts: AtctrainerAircraft['start'][] = [
      { type: 'OnRunway', runway: '36' },
      { type: 'FixOrFrd', fix: 'MADEE', altitude: 7000 },
      { type: 'Coordinates', heading: 90 },
      { type: 'SomethingNew' },
      null,
    ]
    const shown = table(starts.map((start, at) => aircraft(`QQQ${at}`, { start })))
    expect(cells(shown).map((row) => row[3])).toEqual([
      'Runway 36',
      'MADEE',
      'Coordinates',
      'SomethingNew',
      '—',
    ])
  })

  it('says when there is no flight plan, and shows one with parts missing', () => {
    const shown = table([
      aircraft('QQQ101', { flightPlan: null }),
      aircraft('QQQ202', {
        flightPlan: { rules: 'VFR', departure: 'KCMH' } as AtctrainerFlightPlan,
      }),
    ])
    expect(cells(shown).map((row) => row.slice(4))).toEqual([
      ['No flight plan'],
      ['VFR', 'KCMH to —', '—', '—'],
    ])
  })

  it('marks a removed aircraft', () => {
    const shown = table([aircraft('QQQ101'), aircraft('QQQ202', { removed: true })])
    expect(cells(shown).map(([callsign]) => callsign)).toEqual([
      'QQQ101',
      'QQQ202 Removed from ATCTrainer',
    ])
  })

  it('puts an action first on each aircraft that isn’t removed, where one is given', () => {
    const rows = [aircraft('QQQ101'), aircraft('QQQ202', { removed: true })]
    const action = ({ callsign }: AtctrainerAircraft) => createElement('button', null, callsign)
    const shown = page(createElement(AircraftTable, { aircraft: rows, action }))

    const buttons = [...shown.querySelectorAll('tbody tr')].map(
      (row) => row.firstElementChild!.querySelector('button')?.textContent,
    )
    expect(buttons).toEqual(['QQQ101', undefined])
    expect(shown.querySelectorAll('thead th, thead td')).toHaveLength(9)
  })

  it('says when a scenario has no aircraft', () => {
    const shown = table([])
    expect(shown.querySelector('table')).toBeNull()
    expect(shown.textContent).toBe('No aircraft.')
  })

  it('shows a stored scenario’s aircraft on its form', () => {
    const { vnasId, callsign, aircraftType, difficulty } = aircraft('QQQ101')
    const data = { aircraft: [{ id: 'row', vnasId, callsign, aircraftType, difficulty }] }
    const shown = page(ScenarioAircraft({ data } as unknown as UIFieldServerProps))
    expect(cells(shown)).toEqual([['QQQ101', 'B738', 'Easy', '—', 'No flight plan']])
  })
})
