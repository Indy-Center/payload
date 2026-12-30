import { describe, expect, it } from 'vitest'
import type { AtctrainerAircraft } from '@/atctrainer/aircraft'
import { aircraftIsGone, suggestedAircraft, suggestedScenario } from '@/courseware/link-suggestions'

/** What a scenario's form suggests linking by name and by callsign. All of it invented. */

const listed = (id: string, name: string, removed = false) => ({ id, name, removed })

const plane = (vnasId: string, callsign: string, removed = false): AtctrainerAircraft => ({
  vnasId,
  callsign,
  aircraftType: 'E170',
  difficulty: 'hard',
  start: null,
  presetCommands: [],
  flightPlan: null,
  removed,
})

describe('the ATCTrainer scenario suggested for a course’s scenario', () => {
  const push = listed('push', 'Made-up Push')

  it('is the one of its name, trimmed and in any case', () => {
    const all = [push, listed('night', 'Made-up Night')]
    expect(suggestedScenario('Made-up Push', all)).toEqual(push)
    expect(suggestedScenario('  MADE-UP push ', all)).toEqual(push)
    expect(suggestedScenario('Made-up Push', [listed('push', ' Made-up Push ')])?.id).toBe('push')
  })

  it('is none when no name, or only part of one, matches', () => {
    expect(suggestedScenario('Made-up', [push])).toBeNull()
    expect(suggestedScenario('', [push, listed('unnamed', ' ')])).toBeNull()
    expect(suggestedScenario(null, [push])).toBeNull()
  })

  it('is none when two have the name', () => {
    expect(suggestedScenario('Made-up Push', [push, listed('again', 'made-up push')])).toBeNull()
  })

  it('is never a removed one, which doesn’t count as a second either', () => {
    const removed = listed('gone', 'Made-up Push', true)
    expect(suggestedScenario('Made-up Push', [removed])).toBeNull()
    expect(suggestedScenario('Made-up Push', [removed, push])).toEqual(push)
  })
})

describe('the aircraft suggested for an event', () => {
  const first = plane('made-up-1', 'QQQ101')
  const second = plane('made-up-2', 'QQQ202')
  const gone = plane('made-up-3', 'QQQ101', true)

  it('is the one of its callsign, in any case, when it is tied to none', () => {
    expect(suggestedAircraft({ callsign: 'QQQ101' }, [first, second])).toEqual(first)
    expect(suggestedAircraft({ callsign: ' qqq202 ' }, [first, second])).toEqual(second)
    expect(suggestedAircraft({ callsign: 'QQQ1' }, [first, second])).toBeNull()
  })

  it('is none for an event with no callsign', () => {
    expect(suggestedAircraft({ callsign: '' }, [first, plane('made-up-4', '')])).toBeNull()
    expect(suggestedAircraft({}, [first])).toBeNull()
  })

  it('is none when two have the callsign', () => {
    const again = plane('made-up-4', 'qqq101')
    expect(suggestedAircraft({ callsign: 'QQQ101' }, [first, again])).toBeNull()
  })

  it('is never a removed one, which doesn’t count as a second either', () => {
    expect(suggestedAircraft({ callsign: 'QQQ101' }, [gone])).toBeNull()
    expect(suggestedAircraft({ callsign: 'QQQ101' }, [first, gone])).toEqual(first)
  })

  it('is offered where the event’s own is removed or not in the pick, and not otherwise', () => {
    const all = [first, second, gone]
    const tiedTo = (aircraft: string) => ({ aircraft, callsign: 'QQQ101' })
    expect(suggestedAircraft(tiedTo('made-up-3'), all)).toEqual(first)
    expect(suggestedAircraft(tiedTo('nowhere'), all)).toEqual(first)
    expect(suggestedAircraft(tiedTo('made-up-2'), all)).toBeNull()
  })

  it('is none until the pick’s aircraft are read', () => {
    expect(suggestedAircraft({ callsign: 'QQQ101' }, null)).toBeNull()
  })
})

describe('an event’s aircraft', () => {
  const all = [plane('made-up-1', 'QQQ101'), plane('made-up-2', 'QQQ202', true)]

  it('is gone when it is removed or not in the pick', () => {
    expect(aircraftIsGone('made-up-1', all)).toBe(false)
    expect(aircraftIsGone('made-up-2', all)).toBe(true)
    expect(aircraftIsGone('nowhere', all)).toBe(true)
  })

  it('isn’t gone when there is none, or the pick’s aren’t read yet', () => {
    expect(aircraftIsGone(null, all)).toBe(false)
    expect(aircraftIsGone('', all)).toBe(false)
    expect(aircraftIsGone('nowhere', null)).toBe(false)
  })
})
