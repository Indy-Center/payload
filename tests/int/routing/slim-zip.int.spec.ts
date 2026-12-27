import { describe, expect, it } from 'vitest'
import { NASR_FILES } from '@/routing/adaptation/form'
import { readNasr } from '@/routing/adaptation/nasr'
import { notTheBundle, slimZip } from '@/routing/adaptation/slim-zip'
import { openZip } from '@/routing/adaptation/zip'
import { bundleOf, madeUpTables, zipOf } from './nasr-bundle'

/** The zip the screen sends in place of the file chosen: only the files the CMS reads. */

const slim = async (bytes: Uint8Array<ArrayBuffer>, names: readonly string[] = NASR_FILES) => {
  const result = await slimZip(new Blob([bytes]), names)
  if ('refusal' in result) throw new Error(result.refusal)
  return result.zip
}
const refusalOf = async (bytes: Uint8Array<ArrayBuffer>) => {
  const result = await slimZip(new Blob([bytes]), NASR_FILES)
  return 'refusal' in result ? result.refusal : null
}

/** The FAA's whole subscription: its own files, and the bundle as a zip inside it. */
const subscriptionOf = (bundle: Uint8Array, stored: string[] = []) =>
  zipOf(
    {
      'README.txt': 'made up',
      'APT.txt': 'a made-up fixed-width file '.repeat(200),
      'CSV_Data/14_Jan_2027_CSV.zip': bundle,
    },
    stored,
  )

describe('a bundle cut down', () => {
  it('reads as the whole bundle does', async () => {
    const bundle = bundleOf(madeUpTables())

    expect(readNasr(await slim(bundle), new Set())).toEqual(readNasr(bundle, new Set()))
  })

  it('holds the files the CMS reads and nothing else', async () => {
    const bundle = bundleOf(madeUpTables())
    const cut = await slim(bundle)

    expect(cut.length).toBeLessThan(bundle.length)
    const zip = openZip(cut)
    for (const name of NASR_FILES) expect(zip.read(name)).toEqual(openZip(bundle).read(name))
    expect(zip.read('CSV_README.pdf')).toBeNull()
    expect(zip.read('01_Jan_2027_CSV-14_Jan_2027_CSV.zip')).toBeNull()
  })

  it('keeps an entry whose local header leaves its sizes to follow the data', async () => {
    const bundle = zipOf({ 'A.csv': 'one,two\r\n1,2\r\n', 'B.csv': 'left out' })
    // Flag bit 3 on A.csv, and its local header's checksum and sizes zeroed, as a streamed zip has.
    const view = new DataView(bundle.buffer)
    view.setUint16(6, 8, true)
    view.setUint32(14, 0, true)
    view.setUint32(18, 0, true)
    view.setUint32(22, 0, true)

    const zip = openZip(await slim(bundle, ['A.csv']))

    expect(zip.read('A.csv')?.toString()).toBe('one,two\r\n1,2\r\n')
    expect(zip.read('B.csv')).toBeNull()
  })
})

describe('the whole subscription', () => {
  it('gives the bundle inside it, cut down the same', async () => {
    const bundle = bundleOf(madeUpTables())

    expect(await slim(subscriptionOf(bundle))).toEqual(await slim(bundle))
  })

  it('gives it where the bundle is stored and not deflated', async () => {
    const bundle = bundleOf(madeUpTables())

    expect(await slim(subscriptionOf(bundle, ['CSV_Data/14_Jan_2027_CSV.zip']))).toEqual(
      await slim(bundle),
    )
  })

  it('is refused where the bundle inside it lacks a file, naming it', async () => {
    const bundle = bundleOf(madeUpTables(), ['DP_RTE.csv'])

    expect(await refusalOf(subscriptionOf(bundle))).toBe(notTheBundle('DP_RTE.csv'))
  })
})

describe('a file refused', () => {
  it('is a bundle without one of the files, naming it', async () => {
    const refusal = await refusalOf(bundleOf(madeUpTables(), ['DP_RTE.csv']))

    expect(refusal).toBe(notTheBundle('DP_RTE.csv'))
    expect(refusal).toBe(
      'That is not a NASR CSV bundle: DP_RTE.csv is missing. Choose the CSV zip from the FAA’s ' +
        '28-day subscription (CSV_Data/…_CSV.zip), or the whole subscription zip. Nothing was sent.',
    )
  })

  it('is another zip, such as the subscription’s fixed-width files', async () => {
    expect(await refusalOf(zipOf({ 'APT.txt': 'made up', 'FIX.txt': 'made up' }))).toBe(
      notTheBundle('FIX_BASE.csv'),
    )
  })

  it('is not a zip', async () => {
    const text = new TextEncoder().encode('FIX_ID,ICAO_REGION_CODE\r\n')

    expect(await refusalOf(text)).toBe(notTheBundle('FIX_BASE.csv'))
    expect(await refusalOf(new Uint8Array())).toBe(notTheBundle('FIX_BASE.csv'))
  })

  it('is a zip cut short', async () => {
    const bundle = bundleOf(madeUpTables())

    expect(await refusalOf(bundle.slice(bundle.length - 400))).toBe(notTheBundle('FIX_BASE.csv'))
  })
})
