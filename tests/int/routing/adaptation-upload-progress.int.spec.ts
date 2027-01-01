import type { Payload } from 'payload'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { fieldOf, sharedFilesMessage } from '@/routing/adaptation/form'
import { serverStartedAt } from '@/routing/adaptation/progress'
import { openAdaptationUpload } from '@/routing/adaptation/screen'
import { notYourFileMessage } from '@/routing/artcc'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { bundleOf, madeUpTables } from './nasr-bundle'

/**
 * What a check or an upload leaves behind of how far it got, and who the screen shows it to. ZYY is
 * a made-up center, and every id, class, fix and route here is invented.
 */

let payload: Payload
let zid: User
let zyy: User
let both: User
let none: User
let admin: User

const account = (name: string, roles: User['roles'], artccs: string[] = []) =>
  payload.create({
    collection: 'users',
    data: { email: `${name}@example.com`, password: 'example-password', roles, artccs },
  })

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  zid = await account('zid', ['routing:editor'], ['ZID'])
  zyy = await account('zyy', ['routing:editor'], ['ZYY'])
  both = await account('both', ['routing:editor'], ['ZID', 'ZYY'])
  none = await account('none', ['routing:editor'])
  admin = await account('admin', ['cms:admin'])
})

const CHECK = '/routing/adaptation-upload/check'
const UPLOAD = '/routing/adaptation-upload'

type Sent = Record<string, string | Uint8Array<ArrayBuffer>>

const send = (url: string, user: User, sent: Sent) => {
  const formData = new FormData()
  for (const [name, content] of Object.entries(sent)) {
    formData.append(name, new File([content], name))
  }
  return callEndpoint(payload, url, { method: 'post', token: null, user, formData })
}

const bundle = (without?: Parameters<typeof bundleOf>[1]): Sent => ({
  [fieldOf('nasr')]: bundleOf(madeUpTables(), without),
})

const header = (site: string) => `<!-- Local SITE ID        : ${site} -->`

const adar = (head: string, upperAltitude = '99900') => `<ADAR_Records>${head}
  <ADARRecord><ADAR_ID>QROUTE</ADAR_ID>
    <UpperAltitude>${upperAltitude}</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>
    <ADARAutoRouteAlphas><RouteString>..QXAAA.</RouteString></ADARAutoRouteAlphas>
    <ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
    <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
  </ADARRecord></ADAR_Records>`

const adr = (head: string) => `<ADR_Records>${head}
  <ADRRecord><ADR_ID>QDEP</ADR_ID>
    <UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>
    <ADRAutoRouteAlphas><RouteString>..QXAAA..</RouteString></ADRAutoRouteAlphas>
    <ADRTransitionFix><FixName>QXAAA</FixName><TFixType>Append</TFixType></ADRTransitionFix>
    <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>
  </ADRRecord></ADR_Records>`

const classes = `<ACCriteria_Records><AircraftClassCriteria>
    <AircraftClassCriteriaID>QCLASS</AircraftClassCriteriaID>
    <OwningFacility>ZID</OwningFacility>
    <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
  </AircraftClassCriteria></ACCriteria_Records>`

/** An upload that fails, as a fault of ours would, once its release is written. */
async function failedUpload(user: User, sent: Sent, failure: string) {
  const spy = vi.spyOn(payload, 'updateGlobal').mockRejectedValue(new Error(failure))
  try {
    await expect(send(UPLOAD, user, sent)).rejects.toThrow(failure)
  } finally {
    spy.mockRestore()
  }
}

/** The attempts the screen shows them. */
async function seenBy(user: User) {
  const opening = await openAdaptationUpload(payload, user)
  if ('redirect' in opening) throw new Error(`sent to ${opening.redirect}`)
  return opening.lastAttempts
}
/** Whose each attempt is that the screen shows them, newest first. */
const ownersSeenBy = async (user: User) => (await seenBy(user)).map(({ of }) => of)

const center = (artcc: string) => ({ kind: 'center', artcc })
const sender = ({ id, email }: User) => ({ kind: 'sender', id, email })

describe('the last attempt', () => {
  it('lists each step of a check that answered, with its time and memory', async () => {
    await send(CHECK, zid, bundle())

    const [attempt] = await seenBy(zid)
    expect(attempt).toMatchObject({
      which: 'check',
      ended: 'answered',
      serverStartedAt: serverStartedAt(),
    })
    expect(attempt.steps.map(({ step }) => step)).toEqual([
      'receiving the files',
      expect.stringMatching(/^reading NASR CSV bundle \(\.zip\) \(\d+ bytes\)$/),
      'unpacking the bundle',
      'bundle: unzipping',
      'bundle: boundary',
      'bundle: fixes and navaids',
      'bundle: departure procedures',
      expect.stringMatching(/^bundle: which of \d+ fixes are in the area$/),
      'bundle: airways',
      'bundle: arrivals',
      'bundle: CDRs',
      'comparing with what is stored',
      'navigation data against what is stored',
      'airports against what is stored',
      'CDRs against what is stored',
      'answered',
    ])
    for (const { afterMs, memoryMb, heapMb } of attempt.steps) {
      expect(afterMs).toBeGreaterThanOrEqual(0)
      expect(memoryMb).toBeGreaterThan(0)
      expect(heapMb).toBeGreaterThan(0)
    }
  })

  it('is the upload once one follows', async () => {
    await send(CHECK, zid, bundle())
    await send(UPLOAD, zid, bundle())

    expect(await openAdaptationUpload(payload, zid)).toMatchObject({
      lastAttempts: [{ which: 'upload', ended: 'answered' }],
      serverStartedAt: serverStartedAt(),
    })
  })
})

describe('an attempt at the shared files', () => {
  it('is shown to every routing editor, with what it failed with', async () => {
    await failedUpload(zid, { 'ACCriteria.xml': classes }, 'made-up fault')

    for (const user of [zid, zyy, both, none, admin]) {
      expect(await seenBy(user)).toMatchObject([
        { of: { kind: 'shared' }, ended: 'failed', failure: expect.stringContaining('made-up') },
      ])
    }
  })

  it('is shown to them while a file is still being read, and when that refuses it', async () => {
    await send(CHECK, zid, bundle(['DP_RTE.csv']))

    const [attempt] = await seenBy(none)
    expect(attempt).toMatchObject({ of: { kind: 'shared' }, ended: 'refused' })
    expect(attempt.steps.map(({ step }) => step).slice(-2)).toEqual([
      'bundle: unzipping',
      'refused',
    ])
  })

  it('is shown only to its sender and the CMS admin when they don’t keep those files', async () => {
    const answer = await send(CHECK, zyy, { 'ACCriteria.xml': classes })
    expect(answer.body.errors).toEqual([{ message: sharedFilesMessage(['ACCriteria.xml']) }])

    expect(await ownersSeenBy(zyy)).toEqual([sender(zyy)])
    expect(await ownersSeenBy(admin)).toEqual([sender(zyy)])
    expect(await ownersSeenBy(zid)).toEqual([])
  })
})

describe('an attempt at a center’s own file', () => {
  it.each([
    ['ADAR.xml', adar],
    ['ADR.xml', adr],
  ])('that failed on %s is shown only to that center’s editors', async (name, file) => {
    await failedUpload(zyy, { [name]: file(header('ZYY')) }, 'made-up ZYY fault')

    for (const user of [zyy, both, admin]) {
      const attempts = await seenBy(user)
      expect(attempts).toMatchObject([
        {
          of: center('ZYY'),
          ended: 'failed',
          failure: expect.stringContaining('made-up ZYY fault'),
        },
      ])
      expect(attempts[0].steps.map(({ step }) => step)).toEqual([
        'receiving the files',
        expect.stringContaining(`reading ${name}`),
        'comparing with what is stored',
        'failed',
      ])
    }
    expect(await seenBy(zid)).toEqual([])
    expect(await seenBy(none)).toEqual([])
  })

  it('is kept beside another center’s and the shared one, newest first', async () => {
    await failedUpload(zid, { 'ADAR.xml': adar(header('ZID')) }, 'made-up ZID fault')
    await failedUpload(zyy, { 'ADAR.xml': adar(header('ZYY')) }, 'made-up ZYY fault')
    await send(CHECK, zid, { 'ACCriteria.xml': classes })

    const shared = { kind: 'shared' }
    expect(await ownersSeenBy(zid)).toEqual([shared, center('ZID')])
    expect(await ownersSeenBy(zyy)).toEqual([shared, center('ZYY')])
    expect(await ownersSeenBy(both)).toEqual([shared, center('ZYY'), center('ZID')])
    expect(await ownersSeenBy(admin)).toEqual([shared, center('ZYY'), center('ZID')])
    expect(await ownersSeenBy(none)).toEqual([shared])
  })

  it('is that center’s when its records are refused, and when the CMS admin sent it', async () => {
    const answer = await send(CHECK, admin, { 'ADAR.xml': adar(header('ZYY'), 'QHIGH') })
    expect(answer.status).toBe(400)

    expect(await seenBy(zyy)).toMatchObject([{ of: center('ZYY'), ended: 'refused' }])
    expect(await seenBy(zid)).toEqual([])
  })

  it('is that center’s when shared files were sent with it', async () => {
    await send(CHECK, zid, { 'ACCriteria.xml': classes, 'ADAR.xml': adar(header('ZID')) })

    expect(await ownersSeenBy(zid)).toEqual([center('ZID')])
    expect(await ownersSeenBy(zyy)).toEqual([])
  })
})

describe('an attempt of no one center its sender keeps', () => {
  it.each([
    ['names no center', () => adar(''), "That file doesn't say which center it is for."],
    ['is another center’s', () => adar(header('ZID')), notYourFileMessage('ZID')],
  ])('is shown only to its sender and the CMS admin when the file %s', async (_, file, message) => {
    const answer = await send(UPLOAD, zyy, { 'ADAR.xml': file() })
    expect(answer.body.errors).toEqual([{ message }])

    const [attempt, ...others] = await seenBy(zyy)
    expect(attempt).toMatchObject({ of: sender(zyy), ended: 'refused' })
    expect(others).toEqual([])
    expect(await ownersSeenBy(admin)).toEqual([sender(zyy)])
    for (const user of [zid, both, none]) expect(await seenBy(user)).toEqual([])
  })

  it('is its sender’s when it holds files of two centers', async () => {
    await send(CHECK, both, { 'ADAR.xml': adar(header('ZID')), 'ADR.xml': adr(header('ZYY')) })

    expect(await ownersSeenBy(both)).toEqual([sender(both)])
    expect(await ownersSeenBy(admin)).toEqual([sender(both)])
    expect(await ownersSeenBy(zid)).toEqual([])
    expect(await ownersSeenBy(zyy)).toEqual([])
  })
})

describe('an attempt that is still running', () => {
  it('shows its sender the step it is at, before and after its center is known', async () => {
    const seen: unknown[] = []
    const set = payload.kv.set.bind(payload.kv)
    const spy = vi.spyOn(payload.kv, 'set').mockImplementation(async (key, value) => {
      await set(key, value)
      const [attempt] = await seenBy(zyy)
      seen.push([attempt.of.kind, attempt.ended, attempt.steps.at(-1)?.step])
    })
    try {
      await send(CHECK, zyy, { 'ADAR.xml': adar(header('ZYY')) })
    } finally {
      spy.mockRestore()
    }

    expect(seen).toContainEqual(['sender', null, 'receiving the files'])
    expect(seen).toContainEqual(['center', null, 'comparing with what is stored'])
  })
})
