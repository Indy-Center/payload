import { describe, expect, it } from 'vitest'
import { readCdrs as readCdrsOf } from '@/routing/adaptation/cdrs'
import { NotThatFile } from '@/routing/adaptation/not-that-file'

/** The reader of `codedswap_db.csv`, with invented rows. */

const readCdrs = (text: string) => readCdrsOf(text, 'ZID')

const HEADER = 'RCode,Orig,Dest,DepFix,Route String,DCNTR,ACNTR,TCNTRs,CoordReq,Play,NavEqp'

/** A file as the FAA writes it: a byte-order mark, CRLF line ends and a last empty line. */
const file = (...rows: string[]) => `\uFEFF${[HEADER, ...rows].join('\r\n')}\r\n`

const row = (given: Partial<Record<string, string>> = {}) => {
  const values: Record<string, string> = {
    RCode: 'XAAXBBQ1',
    Orig: 'KXAA',
    Dest: 'KXBB',
    DepFix: 'IIIII',
    'Route String': 'KXAA IIIII Q999 JJJJJ KXBB',
    DCNTR: 'ZID',
    ACNTR: 'ZXB',
    TCNTRs: 'ZID ZXB',
    CoordReq: 'N',
    Play: '',
    NavEqp: '2',
    ...given,
  }
  return HEADER.split(',')
    .map((name) => values[name])
    .join(',')
}

const refusal = (text: string) => {
  try {
    readCdrs(text)
  } catch (error) {
    if (error instanceof NotThatFile) return error.message
    throw error
  }
  return null
}

describe('reading codedswap_db.csv', () => {
  it('gives every column of a ZID departure its field', () => {
    expect(readCdrs(file(row({ CoordReq: 'Y', Play: 'MADE UP PLAY' })))).toEqual({
      cdrs: [
        {
          code: 'XAAXBBQ1',
          origin: 'KXAA',
          destination: 'KXBB',
          departureFix: 'IIIII',
          routeString: 'KXAA IIIII Q999 JJJJJ KXBB',
          departureCenter: 'ZID',
          arrivalCenter: 'ZXB',
          traversedCenters: 'ZID ZXB',
          coordinationRequired: true,
          play: 'MADE UP PLAY',
          navEquipment: 2,
        },
      ],
      skipped: 0,
    })
  })

  it('trims fields, upper-cases the code, airports and route, and empties to null', () => {
    const text = file(
      row({
        RCode: ' xaaxbbq1 ',
        Orig: 'kxaa',
        Dest: 'kxbb',
        DepFix: '',
        'Route String': ' kxaa kkkkk kxbb ',
        ACNTR: '',
        TCNTRs: ' ',
        CoordReq: 'y',
        NavEqp: '',
      }),
    )

    expect(readCdrs(text).cdrs).toEqual([
      expect.objectContaining({
        code: 'XAAXBBQ1',
        origin: 'KXAA',
        destination: 'KXBB',
        departureFix: null,
        routeString: 'KXAA KKKKK KXBB',
        arrivalCenter: null,
        traversedCenters: null,
        coordinationRequired: false,
        play: null,
        navEquipment: null,
      }),
    ])
  })

  it.each(['0', '4', '1.5', '01', 'X'])('stores no navigation equipment for %s', (NavEqp) => {
    expect(readCdrs(file(row({ NavEqp }))).cdrs[0].navEquipment).toBeNull()
  })

  it('reads a quoted field holding a comma or a quote, and skips blank lines', () => {
    const text = file('', row({ Play: '"ONE, ""TWO"""' }), '  ')

    expect(readCdrs(text).cdrs.map(({ play, navEquipment }) => [play, navEquipment])).toEqual([
      ['ONE, "TWO"', 2],
    ])
    expect(readCdrs(text).skipped).toBe(0)
  })

  it('counts the rows not kept: other centers’, incomplete ones and replaced repeats', () => {
    const text = file(
      row(),
      row({ RCode: 'XAAXBBQ2', DCNTR: 'ZXA' }),
      row({ RCode: '' }),
      row({ RCode: 'XAAXBBQ3', Orig: '' }),
      row({ RCode: 'XAAXBBQ4', Dest: '' }),
      row({ RCode: 'XAAXBBQ5', 'Route String': '' }),
      row({ RCode: 'xaaxbbq1', DepFix: 'LLLLL' }),
    )

    const read = readCdrs(text)

    expect(read.cdrs.map(({ code, departureFix }) => [code, departureFix])).toEqual([
      ['XAAXBBQ1', 'LLLLL'],
    ])
    expect(read.skipped).toBe(6)
  })

  it('reads the NASR bundle’s CDR.csv, which ends each row with a length it does not keep', () => {
    const bundled = `"${HEADER.split(',').join('","')}","Length"\r\n${row()},426\r\n`

    expect(readCdrs(bundled)).toEqual(readCdrs(file(row())))
  })

  it('refuses a file whose header is not the one expected', () => {
    const message = "That isn't the FAA's CDR file: its header is not the one expected."

    expect(refusal(`${HEADER},Extra\r\n${row()}\r\n`)).toBe(message)
    expect(refusal(`${HEADER.replace('DepFix', 'depfix')}\r\n${row()}\r\n`)).toBe(message)
    expect(refusal(`${row()}\r\n`)).toBe(message)
    expect(refusal('<ADR_Records/>')).toBe(message)
  })

  it('refuses a file with no route departing ZID', () => {
    const message = 'That CDR file has no routes departing ZID. Nothing was changed.'

    expect(refusal(file())).toBe(message)
    expect(refusal(file(row({ DCNTR: 'ZXA' }), row({ 'Route String': '' })))).toBe(message)
  })
})
