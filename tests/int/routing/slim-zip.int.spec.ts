import { describe, expect, it } from 'vitest'
import { NASR_FILES } from '@/routing/adaptation/form'
import { readNasr } from '@/routing/adaptation/nasr'
import { slimZip } from '@/routing/adaptation/slim-zip'
import { openZip } from '@/routing/adaptation/zip'
import { bundleOf, madeUpTables, zipOf } from './nasr-bundle'

/** The zip the screen sends in place of the bundle: only the files the CMS reads. */

describe('a bundle cut down', () => {
  it('reads as the whole bundle does', () => {
    const bundle = bundleOf(madeUpTables())
    const slim = slimZip(bundle, NASR_FILES)!

    expect(readNasr(slim, new Set())).toEqual(readNasr(bundle, new Set()))
  })

  it('holds the files the CMS reads and nothing else', () => {
    const bundle = bundleOf(madeUpTables())
    const slim = slimZip(bundle, NASR_FILES)!

    expect(slim.length).toBeLessThan(bundle.length)
    const zip = openZip(slim)
    for (const name of NASR_FILES) expect(zip.read(name)).toEqual(openZip(bundle).read(name))
    expect(zip.read('CSV_README.pdf')).toBeNull()
    expect(zip.read('01_Jan_2027_CSV-14_Jan_2027_CSV.zip')).toBeNull()
  })

  it('keeps an entry whose local header leaves its sizes to follow the data', () => {
    const bundle = zipOf({ 'A.csv': 'one,two\r\n1,2\r\n', 'B.csv': 'left out' })
    // Flag bit 3 on A.csv, and its local header's checksum and sizes zeroed, as a streamed zip has.
    const view = new DataView(bundle.buffer)
    view.setUint16(6, 8, true)
    view.setUint32(14, 0, true)
    view.setUint32(18, 0, true)
    view.setUint32(22, 0, true)

    const zip = openZip(slimZip(bundle, ['A.csv'])!)

    expect(zip.read('A.csv')?.toString()).toBe('one,two\r\n1,2\r\n')
    expect(zip.read('B.csv')).toBeNull()
  })
})

describe('a file that is not cut down', () => {
  it('is a bundle without one of the files', () => {
    expect(slimZip(bundleOf(madeUpTables(), ['DP_RTE.csv']), NASR_FILES)).toBeNull()
  })

  it('is not a zip', () => {
    expect(slimZip(new TextEncoder().encode('FIX_ID,ICAO_REGION_CODE\r\n'), NASR_FILES)).toBeNull()
    expect(slimZip(new Uint8Array(), NASR_FILES)).toBeNull()
  })

  it('is a zip cut short', () => {
    const bundle = bundleOf(madeUpTables())
    const end = bundle.subarray(bundle.length - 400)

    expect(slimZip(end, NASR_FILES)).toBeNull()
  })
})
