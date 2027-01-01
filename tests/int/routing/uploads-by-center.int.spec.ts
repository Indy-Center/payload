import { Forbidden, type Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import type { AdaptationReport, FileReport } from '@/routing/adaptation/form'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { bundleOf, madeUpTables } from './nasr-bundle'
import { listOf, stubList } from './ourairports'

/**
 * ADAR.xml and ADR.xml are each one center's, the one their header names: who may upload them, and
 * which records they touch and report on. ZYY is a made-up center, and every id, class, criteria,
 * fix and route here is invented.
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
  stubList(listOf([]))
  await resetDatabase(payload)
  zid = await account('zid', ['routing:editor'], ['ZID'])
  zyy = await account('zyy', ['routing:editor'], ['ZYY'])
  both = await account('both', ['routing:editor'], ['ZID', 'ZYY'])
  none = await account('none', ['routing:editor'])
  admin = await account('admin', ['cms:admin'])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

type Sent = Record<string, string | Uint8Array<ArrayBuffer>>

const send = (url: string, user: User, sent: Sent) => {
  const formData = new FormData()
  for (const [name, content] of Object.entries(sent)) {
    formData.append(name, new File([content], name))
  }
  return callEndpoint(payload, url, { method: 'post', token: null, user, formData })
}
const check = (user: User, sent: Sent) => send('/routing/adaptation-upload/check', user, sent)
const upload = (user: User, sent: Sent) => send('/routing/adaptation-upload', user, sent)

/** The reports of an upload that must go through. */
async function filesOf(answering: ReturnType<typeof send>) {
  const answer = await answering
  expect(answer.status).toBe(200)
  return (answer.body as AdaptationReport).files
}

const header = (site: string) => `
  <!-- Local SITE ID        : ${site}                               -->
  <!-- Local Release Version: q100q100                          -->`

/** A record by its id, with what it names; `text` is its route string. */
type Item = {
  id: string
  text?: string
  procedure?: string
  /** Classes of ZYY's. */
  classes?: string[]
  excluded?: string[]
  /** Criteria of ZID's. */
  criteria?: string[]
}

const named = (kind: 'ADAR' | 'ADR', { classes = [], excluded = [], criteria = [] }: Item) => {
  const classOf = (code: string, isExcluded: boolean) => `<${kind}ACClassCriteriaList>
      <AircraftClassCriteriaID>${code}</AircraftClassCriteriaID>
      <AircraftClassCriteriaFac>ZYY</AircraftClassCriteriaFac><IsExcluded>${isExcluded}</IsExcluded>
    </${kind}ACClassCriteriaList>`
  return [
    ...classes.map((code) => classOf(code, false)),
    ...excluded.map((code) => classOf(code, true)),
    ...criteria.map(
      (id) => `<${kind}IERRCriteria>
        <IERRCriteriaID>${id}</IERRCriteriaID><IERRFacility>ZID</IERRFacility>
      </${kind}IERRCriteria>`,
    ),
  ].join('')
}
const ALTITUDES =
  '<UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>'

const adar = (head: string, ...items: Item[]) =>
  `<ADAR_Records>${head}${items
    .map(
      (item) => `<ADARRecord><ADAR_ID>${item.id}</ADAR_ID>${ALTITUDES}
        <ADARAutoRouteAlphas><RouteString>${item.text ?? '..QXAAA.'}</RouteString></ADARAutoRouteAlphas>
        <ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
        <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
        ${named('ADAR', item)}</ADARRecord>`,
    )
    .join('')}</ADAR_Records>`

const adr = (head: string, ...items: Item[]) =>
  `<ADR_Records>${head}${items
    .map(
      (item) => `<ADRRecord><ADR_ID>${item.id}</ADR_ID>${ALTITUDES}
        <ADRAutoRouteAlphas>
          <RouteString>${item.text ?? '..QXAAA..'}</RouteString>
          ${item.procedure ? `<DP_ID>${item.procedure}</DP_ID>` : ''}
        </ADRAutoRouteAlphas>
        <ADRTransitionFix><FixName>QXAAA</FixName><TFixType>Append</TFixType></ADRTransitionFix>
        <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>
        ${named('ADR', item)}</ADRRecord>`,
    )
    .join('')}</ADR_Records>`

const criteriaFile = (...ids: string[]) =>
  `<IERRCriteria_Records>${ids
    .map(
      (id) => `<IERRCriteriaRec>
        <IERRCriteriaID>${id}</IERRCriteriaID><OwningFacility>ZID</OwningFacility>
        <GroupID>QGROUP</GroupID><GroupFacility>ZID</GroupFacility>
      </IERRCriteriaRec>`,
    )
    .join('')}<IERRGroups>
      <GroupID>QGROUP</GroupID><OwningFacility>ZID</OwningFacility>
    </IERRGroups></IERRCriteria_Records>`

const ZID = header('ZID')
const ZYY = header('ZYY')

/** ZID's two files, and ZYY's: each has one id the other center's has too. */
const zidFiles = (): Sent => ({
  'ADAR.xml': adar(ZID, { id: 'QSAME' }, { id: 'QZIDONE' }),
  'ADR.xml': adr(ZID, { id: 'QDSAME' }, { id: 'QDZIDONE' }),
})
const zyyFiles = (): Sent => ({
  'ADAR.xml': adar(ZYY, { id: 'QSAME', text: '..QXYYY.' }, { id: 'QZYYONE' }),
  'ADR.xml': adr(ZYY, { id: 'QDSAME', text: '..QXYYY..' }, { id: 'QDZYYONE' }),
})

/** Everything a center's rows hold, the date each was last written included. */
async function rowsOf(artcc: string) {
  const query = { where: { artcc: { equals: artcc } }, pagination: false, depth: 0 } as const
  const routes = await payload.find({ collection: 'adars', sort: 'adarId', ...query })
  const adrs = await payload.find({ collection: 'adrs', sort: 'adrId', ...query })
  return { adars: routes.docs, adrs: adrs.docs }
}
async function idsOf(artcc: string) {
  const { adars, adrs } = await rowsOf(artcc)
  return { adars: adars.map(({ adarId }) => adarId), adrs: adrs.map(({ adrId }) => adrId) }
}

const records = (counts: Partial<FileReport['records']>) => ({
  added: [],
  changed: [],
  unchanged: [],
  editedByHand: [],
  removed: [],
  skipped: 0,
  ...counts,
})

describe('a center’s own files', () => {
  it('load beside another center’s, and the report counts only theirs', async () => {
    await upload(zid, zidFiles())
    const before = await rowsOf('ZID')
    expect(before.adars).toHaveLength(2)
    expect(before.adrs).toHaveLength(2)

    for (const act of [check, upload]) {
      const files = await filesOf(act(zyy, zyyFiles()))
      expect(files.adar!.records).toEqual(records({ added: ['QSAME', 'QZYYONE'] }))
      expect(files.adr!.records).toEqual(records({ added: ['QDSAME', 'QDZYYONE'] }))
    }

    expect(await rowsOf('ZID')).toEqual(before)
    // Both centers hold a record of the same id, each with its own values.
    expect(await rowsOf('ZYY')).toMatchObject({
      adars: [{ adarId: 'QSAME', routeString: '..QXYYY.' }, { adarId: 'QZYYONE' }],
      adrs: [{ adrId: 'QDSAME', routeString: '..QXYYY..' }, { adrId: 'QDZYYONE' }],
    })
  })

  it('replace and remove only that center’s records when uploaded again', async () => {
    await upload(zid, zidFiles())
    await upload(zyy, zyyFiles())
    const before = await rowsOf('ZID')

    const files = await filesOf(
      upload(zyy, {
        'ADAR.xml': adar(ZYY, { id: 'QSAME', text: '..QXZZZ.' }),
        'ADR.xml': adr(ZYY, { id: 'QDSAME', text: '..QXZZZ..' }),
      }),
    )

    expect(files.adar!.records).toEqual(records({ changed: ['QSAME'], removed: ['QZYYONE'] }))
    expect(files.adr!.records).toEqual(records({ changed: ['QDSAME'], removed: ['QDZYYONE'] }))
    expect(await idsOf('ZYY')).toEqual({ adars: ['QSAME'], adrs: ['QDSAME'] })
    expect(await rowsOf('ZID')).toEqual(before)
  })

  it('leave another center’s alone when they are ZID’s, though they lack all of them', async () => {
    await upload(zyy, zyyFiles())
    const before = await rowsOf('ZYY')

    const files = await filesOf(
      upload(zid, {
        'ADAR.xml': adar(ZID, { id: 'QZIDONE' }),
        'ADR.xml': adr(ZID, { id: 'QDZIDONE' }),
      }),
    )

    expect(files.adar!.records).toEqual(records({ added: ['QZIDONE'] }))
    expect(files.adr!.records).toEqual(records({ added: ['QDZIDONE'] }))
    expect(await rowsOf('ZYY')).toEqual(before)
  })

  it('go each to its own center when two centers’ are sent together', async () => {
    const sent = { 'ADAR.xml': zidFiles()['ADAR.xml'], 'ADR.xml': zyyFiles()['ADR.xml'] }

    await filesOf(upload(both, sent))

    expect(await idsOf('ZID')).toEqual({ adars: ['QSAME', 'QZIDONE'], adrs: [] })
    expect(await idsOf('ZYY')).toEqual({ adars: [], adrs: ['QDSAME', 'QDZYYONE'] })
  })

  it('may be uploaded by the CMS admin, whichever center’s they are', async () => {
    await filesOf(upload(admin, zidFiles()))
    await filesOf(upload(admin, zyyFiles()))

    expect((await idsOf('ZID')).adars).toEqual(['QSAME', 'QZIDONE'])
    expect((await idsOf('ZYY')).adars).toEqual(['QSAME', 'QZYYONE'])
  })
})

describe('refusing a center’s file', () => {
  it.each(['ADAR.xml', 'ADR.xml'])(
    'is for an %s of a center its uploader doesn’t hold, at a check and an upload',
    async (name) => {
      await upload(zyy, zyyFiles())
      const before = await rowsOf('ZYY')
      // It would change one of ZYY's records and remove the other.
      const sent = { [name]: (name === 'ADAR.xml' ? adar : adr)(ZYY, { id: 'QSAME' }) }

      for (const user of [zid, none]) {
        for (const act of [check, upload]) {
          const answer = await act(user, sent)
          expect(answer.status).toBe(403)
          expect(answer.body).toEqual({
            errors: [{ message: "That file is ZYY's. You aren't an editor for ZYY." }],
          })
        }
      }
      expect(await rowsOf('ZYY')).toEqual(before)
    },
  )

  it('takes down the file of their own sent with it', async () => {
    const answer = await upload(zyy, {
      'ADAR.xml': zyyFiles()['ADAR.xml'],
      'ADR.xml': zidFiles()['ADR.xml'],
    })

    expect(answer.status).toBe(403)
    expect(answer.body).toEqual({
      errors: [{ message: "That file is ZID's. You aren't an editor for ZID." }],
    })
    expect(await idsOf('ZYY')).toEqual({ adars: [], adrs: [] })
  })

  it.each([
    ['no header', '', ''],
    ['a header with no site id', '<!-- Local Release Version: q100q100 -->', ''],
    ['an empty site id', '<!-- Local SITE ID        :            -->', ''],
    ['a site id that is not a center’s', header('ZYYX'), ''],
    ['a site id only in a later comment', '', header('ZYY')],
  ])('is for one with %s, whoever sends it', async (_, head, later) => {
    const files = {
      'ADAR.xml': adar(head, { id: 'QSAME' }).replace('</ADAR_Records>', `${later}$&`),
      'ADR.xml': adr(head, { id: 'QDSAME' }).replace('</ADR_Records>', `${later}$&`),
    }
    for (const [name, text] of Object.entries(files)) {
      for (const user of [zyy, admin]) {
        for (const act of [check, upload]) {
          const answer = await act(user, { [name]: text })
          expect(answer.status).toBe(400)
          expect(answer.body).toEqual({
            errors: [{ message: "That file doesn't say which center it is for." }],
          })
        }
      }
    }
    expect((await payload.count({ collection: 'adars' })).totalDocs).toBe(0)
    expect((await payload.count({ collection: 'adrs' })).totalDocs).toBe(0)
  })
})

describe('what another center’s upload makes and reports', () => {
  it('makes a class no file defines, which its holder still can’t make or edit', async () => {
    const files = await filesOf(
      upload(zyy, { 'ADAR.xml': adar(ZYY, { id: 'QZYYONE', classes: ['QCLASS'] }) }),
    )
    expect(files.adar!.notes).toEqual([
      'Record QZYYONE names class ZYY QCLASS, which no uploaded ACCriteria.xml defines.',
    ])
    const collection = 'aircraft-classes'
    const stored = async () => (await payload.find({ collection, depth: 0 })).docs
    const made = await stored()
    expect(made).toMatchObject([{ facility: 'ZYY', code: 'QCLASS', defined: false }])

    const as = { user: zyy, overrideAccess: false } as const
    for (const attempt of [
      () => payload.create({ collection, data: { facility: 'ZYY', code: 'QOTHER' }, ...as }),
      () => payload.update({ collection, id: made[0].id, data: { label: 'Renamed' }, ...as }),
    ]) {
      const error = await attempt().then(
        () => null,
        (reason: unknown) => reason,
      )
      expect(error).toBeInstanceOf(Forbidden)
      expect((error as Forbidden).message).toBe('You are not allowed to perform this action.')
    }
    expect(await stored()).toEqual(made)
  })

  it('counts only that center’s records among those v1 leaves out', async () => {
    const leftOut = (count: number) => [{ reason: 'An excluded aircraft class', count }]
    const excluded = ['QCLASS']
    const ofZid = await filesOf(
      upload(zid, {
        'ADAR.xml': adar(ZID, { id: 'QA', excluded }, { id: 'QB', excluded }),
        'ADR.xml': adr(ZID, { id: 'QDA', excluded }, { id: 'QDB', excluded }),
      }),
    )
    expect(ofZid.adar!.leftOut).toEqual(leftOut(2))
    expect(ofZid.adr!.leftOut).toEqual(leftOut(2))

    const ofZyy = await filesOf(
      upload(zyy, {
        'ADAR.xml': adar(ZYY, { id: 'QA', excluded }, { id: 'QC' }),
        'ADR.xml': adr(ZYY, { id: 'QDA', excluded }, { id: 'QDC' }),
      }),
    )
    expect(ofZyy.adar!.leftOut).toEqual(leftOut(1))
    expect(ofZyy.adr!.leftOut).toEqual(leftOut(1))
  })
})

describe('the shared files’ reports', () => {
  const warning = (record: string) =>
    `Record ${record} names criteria ZID Q-DROPPED, which no uploaded IERRCriteria.xml defines.`

  /** A route and an ADR of each center that name a criteria the next IERRCriteria.xml drops. */
  beforeEach(async () => {
    const criteria = ['Q-DROPPED']
    await filesOf(
      upload(admin, {
        'IERRCriteria.xml': criteriaFile('Q-KEPT', 'Q-DROPPED'),
        'ADAR.xml': adar(ZID, { id: 'QZIDONE', criteria }),
        'ADR.xml': adr(ZID, { id: 'QDZIDONE', criteria, procedure: 'WXDEP1' }),
      }),
    )
    await filesOf(
      upload(zyy, {
        'ADAR.xml': adar(ZYY, { id: 'QZYYONE', criteria }),
        'ADR.xml': adr(ZYY, { id: 'QDZYYONE', criteria, procedure: 'WXDEP1' }),
      }),
    )
  })

  const dropping = { 'IERRCriteria.xml': criteriaFile('Q-KEPT') }

  it('warn of a dropped criteria only for records of centers the uploader holds', async () => {
    const ofZid = (await filesOf(check(zid, dropping))).ierrcriteria!
    expect(ofZid.notes).toEqual([warning('QZIDONE'), warning('QDZIDONE')])

    const ofAll = (await filesOf(check(admin, dropping))).ierrcriteria!
    expect([...ofAll.notes!].sort()).toEqual(
      ['QDZIDONE', 'QDZYYONE', 'QZIDONE', 'QZYYONE'].map(warning),
    )
  })

  it('keep a criteria that only another center’s record names', async () => {
    const files = await filesOf(
      upload(zid, {
        ...dropping,
        'ADAR.xml': adar(ZID, { id: 'QZIDONE' }),
        'ADR.xml': adr(ZID, { id: 'QDZIDONE' }),
      }),
    )
    // ZID's records, which the same upload replaces, no longer name it; now only ZYY's do.
    expect(files.ierrcriteria!.notes).toBeUndefined()

    const again = (await filesOf(upload(zid, dropping))).ierrcriteria!
    expect(again.records).toMatchObject({ unchanged: ['ZID Q-KEPT', 'ZID Q-DROPPED'], removed: [] })
    expect(again.notes).toBeUndefined()
    expect((await rowsOf('ZYY')).adars[0].navRequirements).toHaveLength(1)
  })

  it('still warn of one center’s records when another’s files are sent along', async () => {
    const files = await filesOf(
      check(admin, {
        ...dropping,
        'ADAR.xml': adar(ZID, { id: 'QZIDONE' }),
        'ADR.xml': adr(ZID, { id: 'QDZIDONE' }),
      }),
    )
    expect(files.ierrcriteria!.notes).toEqual([warning('QZYYONE'), warning('QDZYYONE')])
  })

  const disagrees = (id: string) =>
    `ADR ${id} and procedure WXDEP1 disagree on RNAV: the procedure has it.`

  it('note on the bundle’s procedures only the ADRs of centers the uploader holds', async () => {
    const sent = { 'NASR CSV bundle (.zip)': bundleOf(madeUpTables()) }

    const ofZid = (await filesOf(check(zid, sent))).nasr!
    expect(ofZid.departureProcedures.notes).toEqual([disagrees('QDZIDONE')])
    const ofAll = (await filesOf(check(admin, sent))).nasr!
    expect(ofAll.departureProcedures.notes).toEqual([disagrees('QDZIDONE'), disagrees('QDZYYONE')])
  })

  it('note both centers’ ADRs on the bundle sent with one center’s ADR.xml, and that center’s on it', async () => {
    const files = await filesOf(
      check(admin, {
        'NASR CSV bundle (.zip)': bundleOf(madeUpTables()),
        'ADR.xml': adr(ZYY, { id: 'QDZYYTWO', procedure: 'WXDEP1' }),
      }),
    )
    expect(files.nasr!.departureProcedures.notes).toEqual([
      disagrees('QDZYYTWO'),
      disagrees('QDZIDONE'),
    ])
    expect(files.adr!.notes!.filter((note) => note.includes('RNAV'))).toEqual([
      disagrees('QDZYYTWO'),
    ])
  })
})
