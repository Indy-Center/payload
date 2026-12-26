import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readAdr } from '@/routing/adaptation/adr'
import { parseCoordinate } from '@/routing/adaptation/airport'
import {
  ALTITUDE_MESSAGE,
  ALTITUDE_ORDER_MESSAGE,
  ORDER_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
} from '@/routing/route'

/** Reading ADR.xml, with made-up files: what its records become, and what is refused in them. */

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')
const fixture = (name: string) => readFile(path.join(fixtures, name), 'utf8')

/** The parts of a record that reads without a fault, each replaceable to make one. */
const parts = {
  id: '<ADR_ID>FAKE1</ADR_ID>',
  upper: '<UpperAltitude>99900</UpperAltitude>',
  lower: '<LowerAltitude>0</LowerAltitude>',
  order: '<Order>1</Order>',
  limit: '',
  alphas: '<RouteString>..ZZPPP..</RouteString>',
  fixes:
    '<ADRTransitionFix><FixName>ZZPPP</FixName><ICAOCode>X1</ICAOCode><TFixType>Append</TFixType></ADRTransitionFix>',
  airports: '<ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>',
  classes: '',
  criteria: '',
  lines: '',
}
const record = (changes: Partial<typeof parts> = {}) => {
  const { alphas, ...rest } = { ...parts, ...changes }
  return `<ADRRecord>${Object.values(rest).join('')}<ADRAutoRouteAlphas>${alphas}</ADRAutoRouteAlphas></ADRRecord>`
}
const point = (latitude = '10000000N', longitude = '020000000W') =>
  `<ADRLineCoordinates><Latitude>${latitude}</Latitude><Longitude>${longitude}</Longitude></ADRLineCoordinates>`
const line = ({
  type = 'Direct_Route',
  list = '',
  points = point() + point(),
  upper = '99900',
  distance = '50',
} = {}) =>
  `<ADRCrossingLine>
    <CrossingLineID>FAKELINE</CrossingLineID>
    <UpperAltitude>${upper}</UpperAltitude><LowerAltitude>0</LowerAltitude>
    <CrossingLineApplicability>
      <ApplicabilityType>${type}</ApplicabilityType><PriorityInd>false</PriorityInd>${list}
    </CrossingLineApplicability>
    <TransitionLineDistance>${distance}</TransitionLineDistance>${points}
  </ADRCrossingLine>`
const fileOf = (...records: string[]) => `<ADR_Records>${records.join('')}</ADR_Records>`
const faultsOf = async (...records: string[]) =>
  (await readAdr(fileOf(...records))).faults.map(({ message }) => message)

describe('reading ADR.xml', () => {
  it('reads every value of a record, its transition fixes and its crossing lines', async () => {
    const file = await readAdr(await fixture('adr-first.xml'))

    expect(file.faults).toEqual([])
    expect(file.release).toEqual({ version: 't501a501', date: '2027-01-15' })
    expect(file.records).toHaveLength(2)
    expect(file.records[0]).toEqual({
      index: 0,
      adrId: 'MADEUP1',
      airports: ['KCMH', 'I69'],
      lowerAltitude: 11000,
      upperAltitude: 99900,
      order: 40,
      autoRouteLimit: 120,
      aircraftClasses: ['NATJ', 'NATK'],
      navRequirements: [{ criteria: 'rnav-departure', priority: 7 }],
      routeString: '.ZZPP4.ZZQQQ..ZZRRR..',
      silentRouteString: null,
      clearanceText: 'INVENTED TEXT',
      procedure: 'ZZPP4',
      protectedAreaOverwrite: 'Prohibit',
      contentCriteria: ['..ZZRRR..ZZUUU..', '..ZZVVV..'],
      faaComment: 'Invented comment for the first test ADR.',
      transitionFixes: [
        { fix: 'ZZQQQ', region: 'X1', kind: 'explicit', index: 3, procedure: null },
        { fix: 'ZZSSS', region: 'X1', kind: 'implicit', index: 2, procedure: 'ZZPP4' },
        { fix: 'ZZTTT', region: 'X2', kind: 'append', index: null, procedure: null },
      ],
      crossingLines: [
        {
          lineId: 'LINEONE',
          transitionFix: 'ZZQQQ',
          region: 'X1',
          distance: 65,
          lowerAltitude: 12000,
          upperAltitude: 23000,
          airports: ['KCMH', 'KDAY'],
          aircraftClasses: ['NATJ', 'XXONLYLINE'],
          applicability: 'direct-or-adapted',
          prefersLine: true,
          routeListKind: 'prohibited',
          routeList: [
            { type: 'AIRWAY', routeId: 'X901' },
            { type: 'DP', routeId: 'ZZPP4' },
          ],
          points: [
            { latitude: 12.512533, longitude: -45.2525 },
            { latitude: -7.108333, longitude: 101.344583 },
          ],
        },
        {
          lineId: 'LINETWO',
          // Not one of the record's transition fixes: kept as given, with no fault and no note.
          transitionFix: 'ZZWWW',
          region: 'X2',
          distance: 110,
          lowerAltitude: 0,
          upperAltitude: 99900,
          airports: ['I69'],
          aircraftClasses: [],
          applicability: 'direct',
          prefersLine: false,
          routeListKind: null,
          routeList: [],
          points: [
            { latitude: 10, longitude: -20 },
            { latitude: 11, longitude: -20 },
            { latitude: 12, longitude: -21.5 },
          ],
        },
      ],
    })
    expect(file.notes).toEqual([])
  })

  it('reads a silent record: its silent route string set and its route string null', async () => {
    const { records } = await readAdr(await fixture('adr-first.xml'))

    expect(records[1]).toMatchObject({
      adrId: 'MADEUP2',
      routeString: null,
      silentRouteString: '..ZZXYZ..',
      clearanceText: null,
      procedure: null,
      protectedAreaOverwrite: null,
      autoRouteLimit: null,
      aircraftClasses: [],
      navRequirements: [],
      contentCriteria: [],
      crossingLines: [],
    })
  })

  it("names the airports of records and of lines, a line's own among them", async () => {
    const { airportIds } = await readAdr(await fixture('adr-first.xml'))

    expect([...airportIds].sort()).toEqual(['I69', 'KCMH', 'KDAY', 'KIND'])
  })

  it('notes a silent record that carries clearance text, and no other', async () => {
    const text = '<ClearanceSupportAlphas>INVENTED</ClearanceSupportAlphas>'
    const { notes, faults } = await readAdr(
      fileOf(
        record({ alphas: `${text}<SilentRouteString>..ZZPPP..</SilentRouteString>` }),
        record({ id: '<ADR_ID>FAKE2</ADR_ID>', alphas: `${text}${parts.alphas}` }),
      ),
    )

    expect(faults).toEqual([])
    expect(notes).toEqual([
      "Record FAKE1 is silent and carries clearance text, which ICT doesn't use yet.",
    ])
  })

  it('takes coordinates to decimal degrees, north and east positive', () => {
    expect(parseCoordinate('12345678N', 'latitude')).toBe(12.582439)
    expect(parseCoordinate('12345678S', 'latitude')).toBe(-12.582439)
    expect(parseCoordinate('101234550W', 'longitude')).toBe(-101.395972)
    expect(parseCoordinate('101234550E', 'longitude')).toBe(101.395972)
  })
})

describe('what is refused in ADR.xml', () => {
  it('refuses another file', async () => {
    await expect(readAdr('<Airport_Records></Airport_Records>')).rejects.toThrow(
      "That isn't an ADR file: its root element is <Airport_Records>.",
    )
  })

  it('refuses a file with no records, and only then says so', async () => {
    const message = 'That ADR.xml has no routes in it. Nothing was changed.'

    expect(await faultsOf()).toEqual([message])
    expect(await faultsOf(record({ id: '' }))).toEqual(['Record 1 has no ADR_ID.'])
  })

  const classOf = (code: string, excluded: boolean) =>
    `<ADRACClassCriteriaList><AircraftClassCriteriaID>${code}</AircraftClassCriteriaID><IsExcluded>${excluded}</IsExcluded></ADRACClassCriteriaList>`
  const criteriaOf = (id: string, priority: string) =>
    `<ADRIERRCriteria><IERRCriteriaID>${id}</IERRCriteriaID><RoutePriority>${priority}</RoutePriority></ADRIERRCriteria>`

  it.each<[string, Partial<typeof parts>, string[]]>([
    [
      'an altitude out of range',
      { upper: '<UpperAltitude>100000</UpperAltitude>' },
      [`Record FAKE1: ${ALTITUDE_MESSAGE}`],
    ],
    ['a missing altitude', { lower: '' }, [`Record FAKE1: ${ALTITUDE_MESSAGE}`]],
    [
      'altitudes the wrong way round',
      {
        lower: '<LowerAltitude>5000</LowerAltitude>',
        upper: '<UpperAltitude>4000</UpperAltitude>',
      },
      [`Record FAKE1: ${ALTITUDE_ORDER_MESSAGE}`],
    ],
    ['a missing order', { order: '' }, [`Record FAKE1: ${ORDER_MESSAGE}`]],
    [
      'an order that is not whole',
      { order: '<Order>1.5</Order>' },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
    [
      'an auto route limit that is not whole',
      { limit: '<AutoRouteLimit>many</AutoRouteLimit>' },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
    [
      'no route string of either kind',
      { alphas: '' },
      ['Record FAKE1 has neither a route string nor a silent route string.'],
    ],
    [
      'both route strings',
      { alphas: `${parts.alphas}<SilentRouteString>..ZZPPP..</SilentRouteString>` },
      ['Record FAKE1 has both a route string and a silent route string.'],
    ],
    ['no airport', { airports: '' }, ['Record FAKE1 names no airport.']],
    ['no transition fix', { fixes: '' }, ['Record FAKE1 has no transition fix.']],
    [
      'an unknown kind of transition fix',
      { fixes: parts.fixes.replace('Append', 'Sideways') },
      ["Record FAKE1 has a transition fix of type Sideways, which the CMS can't read."],
    ],
    [
      'a transition fix whose index is not whole',
      { fixes: parts.fixes.replace('</TFixType>', '</TFixType><TFixIndex>two</TFixIndex>') },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
    [
      'an excluded class',
      { classes: classOf('NATK', true) + classOf('NATJ', false) },
      ["Record FAKE1 excludes aircraft class NATK. Excluded classes aren't supported yet."],
    ],
    [
      'an unknown IERR criteria',
      { criteria: criteriaOf('MADE-UP', '1') },
      [
        "Record FAKE1 has IERR criteria MADE-UP, which isn't one of RNAV-DEPARTURE, RNAV-ARRIVAL or POINT-TO-POINT.",
      ],
    ],
    [
      'a route priority that is not whole',
      { criteria: criteriaOf('RNAV-DEPARTURE', 'first') },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
    [
      "an unknown applicability of a line's",
      { lines: line({ type: 'Curved_Route' }) },
      ["Record FAKE1, line FAKELINE: applicability Curved_Route isn't one the CMS can read."],
    ],
    [
      "an unknown kind of a line's route list",
      { lines: line({ list: '<RouteList><RouteListType>Optional</RouteListType></RouteList>' }) },
      ["Record FAKE1, line FAKELINE: route list type Optional isn't one the CMS can read."],
    ],
    [
      'a latitude that is not one',
      { lines: line({ points: point('nowhere') + point() }) },
      ["Record FAKE1, line FAKELINE: a point's latitude or longitude can't be read."],
    ],
    [
      'longitudes that are not, once for the line',
      { lines: line({ points: point(undefined, '') + point(undefined, '20W') }) },
      ["Record FAKE1, line FAKELINE: a point's latitude or longitude can't be read."],
    ],
    [
      'a line of one point',
      { lines: line({ points: point() }) },
      ['Record FAKE1, line FAKELINE has fewer than two points.'],
    ],
    [
      "a line's altitude out of range",
      { lines: line({ upper: '100000' }) },
      [`Record FAKE1: ${ALTITUDE_MESSAGE}`],
    ],
    [
      "a line's distance that is not whole",
      { lines: line({ distance: 'far' }) },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
    [
      'a line with no distance',
      { lines: line().replace('<TransitionLineDistance>50</TransitionLineDistance>', '') },
      [`Record FAKE1: ${WHOLE_NUMBER_MESSAGE}`],
    ],
  ])('refuses %s', async (_, changes, messages) => {
    expect(await faultsOf(record(changes))).toEqual(messages)
  })

  it('names a repeated ADR_ID once, however often it is repeated', async () => {
    expect(await faultsOf(record(), record(), record())).toEqual(['ADR_ID FAKE1 appears twice.'])
  })

  it('lists the faults of a whole file together, in file order', async () => {
    const { faults } = await readAdr(
      fileOf(record({ airports: '', fixes: '' }), record({ id: '' }), record()),
    )

    expect(faults).toEqual([
      { index: 0, message: 'Record FAKE1 names no airport.' },
      { index: 0, message: 'Record FAKE1 has no transition fix.' },
      { index: 1, message: 'Record 2 has no ADR_ID.' },
      { index: 2, message: 'ADR_ID FAKE1 appears twice.' },
    ])
  })
})
