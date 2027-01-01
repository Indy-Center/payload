import type { PostgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, type Payload, type PayloadRequest } from 'payload'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as migration from '@/migrations/20270101_143237_center_releases'
import type { User } from '@/payload-types'
import { recordCenterRelease } from '@/routing/adaptation/releases'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { readRouting } from '../routing-reads/helpers'

/**
 * The release each center's ADAR.xml and ADR.xml was uploaded from, kept apart from every other
 * center's. ZYY is a made-up center, and every id, route and release here is invented.
 */

let payload: Payload
let zid: User
let zyy: User

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  const account = (artcc: string) =>
    payload.create({
      collection: 'users',
      data: {
        email: `${artcc.toLowerCase()}@example.com`,
        password: 'example-password',
        roles: ['routing:editor'],
        artccs: [artcc],
      },
    })
  zid = await account('ZID')
  zyy = await account('ZYY')
})

const header = (site: string, version: string) => `
  <!-- Local SITE ID        : ${site}                               -->
  <!-- Local Release Version: ${version}                        -->`

const ALTITUDES =
  '<UpperAltitude>99900</UpperAltitude><LowerAltitude>0</LowerAltitude><Order>1</Order>'

const adar = (site: string, version: string) => `<ADAR_Records>${header(site, version)}
  <ADARRecord><ADAR_ID>QROUTE</ADAR_ID>${ALTITUDES}
    <ADARAutoRouteAlphas><RouteString>..QXAAA.</RouteString></ADARAutoRouteAlphas>
    <ADARArrivalList><AirportID>KIND</AirportID></ADARArrivalList>
    <ADARDepartureList><AirportID>KCMH</AirportID></ADARDepartureList>
  </ADARRecord></ADAR_Records>`

const adr = (site: string, version: string) => `<ADR_Records>${header(site, version)}
  <ADRRecord><ADR_ID>QDEP</ADR_ID>${ALTITUDES}
    <ADRAutoRouteAlphas><RouteString>..QXAAA..</RouteString></ADRAutoRouteAlphas>
    <ADRTransitionFix><FixName>QXAAA</FixName><TFixType>Append</TFixType></ADRTransitionFix>
    <ADRAirportList><AirportID>KCMH</AirportID></ADRAirportList>
  </ADRRecord></ADR_Records>`

const classes = `<ACCriteria_Records><AircraftClassCriteria>
    <AircraftClassCriteriaID>QCLASS</AircraftClassCriteriaID>
    <OwningFacility>ZID</OwningFacility>
    <ACCAircraftTypeFilter><AircraftType>B738</AircraftType></ACCAircraftTypeFilter>
  </AircraftClassCriteria></ACCriteria_Records>`

async function upload(user: User, sent: Record<string, string>) {
  const formData = new FormData()
  for (const [name, text] of Object.entries(sent)) formData.append(name, new File([text], name))
  const answer = await callEndpoint(payload, '/routing/adaptation-upload', {
    method: 'post',
    token: null,
    user,
    formData,
  })
  expect(answer.body.errors).toBeUndefined()
  expect(answer.status).toBe(200)
}

const global = () => payload.findGlobal({ slug: 'adaptation-data', depth: 0 })
const entriesOf = async (artcc: string) =>
  ((await global()).centerReleases ?? []).filter((entry) => entry.artcc === artcc)
/** The version each center's file is recorded with, such as "ZID adar q1". */
const versions = async () =>
  ((await global()).centerReleases ?? [])
    .map(({ artcc, file, releaseVersion }) => `${artcc} ${file} ${releaseVersion}`)
    .sort()

describe('an upload of a center’s file', () => {
  it('records its release, and leaves another center’s and the one v1 serves', async () => {
    await upload(zid, { 'ADAR.xml': adar('ZID', 'q101q101'), 'ADR.xml': adr('ZID', 'q102q102') })
    const before = await entriesOf('ZID')
    expect(before).toMatchObject([
      { file: 'adar', releaseVersion: 'q101q101', uploadedBy: zid.id },
      { file: 'adr', releaseVersion: 'q102q102', uploadedBy: zid.id },
    ])

    await upload(zyy, { 'ADAR.xml': adar('ZYY', 'q201q201'), 'ADR.xml': adr('ZYY', 'q202q202') })

    expect(await entriesOf('ZID')).toEqual(before)
    expect(await entriesOf('ZYY')).toMatchObject([
      { file: 'adar', releaseVersion: 'q201q201', uploadedBy: zyy.id },
      { file: 'adr', releaseVersion: 'q202q202', uploadedBy: zyy.id },
    ])
    expect((await readRouting(payload, '/routing/v1/adars')).body.release.version).toBe('q101q101')
    expect((await readRouting(payload, '/routing/v1/adrs')).body.release.version).toBe('q102q102')
  })

  it('replaces only that center’s entry for that file', async () => {
    await upload(zyy, { 'ADAR.xml': adar('ZYY', 'q201q201'), 'ADR.xml': adr('ZYY', 'q202q202') })
    // ZID has uploaded nothing yet, and v1 serves no one else's release.
    for (const read of ['adars', 'adrs'])
      expect((await readRouting(payload, `/routing/v1/${read}`)).body.release).toEqual({
        version: null,
        date: null,
      })
    await upload(zid, { 'ADAR.xml': adar('ZID', 'q101q101') })

    await upload(zyy, { 'ADAR.xml': adar('ZYY', 'q203q203') })

    expect(await versions()).toEqual(['ZID adar q101q101', 'ZYY adar q203q203', 'ZYY adr q202q202'])
  })

  it.each([
    ['another center’s file', () => ({ 'ADAR.xml': adar('ZID', 'q101q101') })],
    ['a file every center shares', () => ({ 'ACCriteria.xml': classes })],
  ])('is not put back by an upload of %s at the same time', async (_, sent) => {
    await upload(zyy, { 'ADAR.xml': adar('ZYY', 'q201q201') })
    const transactionID = (await payload.db.beginTransaction())!
    const req = await createLocalReq({ user: { ...zyy, collection: 'users' } }, payload)
    req.transactionID = transactionID
    await recordCenterRelease(req, 'ZYY', 'adar', { version: 'q203q203', date: null })

    // ZID's upload reaches its own release before ZYY's is committed.
    const other = upload(zid, sent())
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await payload.db.commitTransaction(transactionID)
    await other

    expect(await versions()).toContain('ZYY adar q203q203')
  })
})

describe('the migration', () => {
  const db = () => (payload.db as unknown as PostgresAdapter).drizzle
  const pool = () => (payload.db as unknown as PostgresAdapter).pool
  const args = () => ({ db: db(), payload, req: {} as PayloadRequest })
  const uploadedAt = '2027-01-15T12:30:00.000Z'

  /** Runs the migration over the row as `old` left it in the old shape. */
  async function migrateFrom(old: () => Promise<unknown>) {
    await migration.down(args())
    try {
      await old()
    } finally {
      await migration.up(args())
    }
  }

  it('makes the ADAR and ADR releases ZID’s, and leaves the shared files’', async () => {
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: { accriteria: { releaseVersion: 'q103q103', uploadedAt, uploadedBy: zid.id } },
    })

    await migrateFrom(() =>
      pool().query(
        `UPDATE adaptation_data SET
           adar_release_version = 'q101q101', adar_release_date = '2027-01-14',
           adar_uploaded_at = $1, adar_uploaded_by_id = $2,
           adr_uploaded_at = $1, adr_uploaded_by_id = $3`,
        [uploadedAt, zid.id, zyy.id],
      ),
    )

    const stored = await global()
    expect(stored.centerReleases).toEqual([
      {
        id: expect.any(String),
        artcc: 'ZID',
        file: 'adar',
        releaseVersion: 'q101q101',
        releaseDate: '2027-01-14',
        uploadedAt,
        uploadedBy: zid.id,
      },
      // A file whose header named no release.
      {
        id: expect.any(String),
        artcc: 'ZID',
        file: 'adr',
        releaseVersion: null,
        releaseDate: null,
        uploadedAt,
        uploadedBy: zyy.id,
      },
    ])
    expect(stored.accriteria).toMatchObject({
      releaseVersion: 'q103q103',
      uploadedAt,
      uploadedBy: zid.id,
    })

    // The next upload replaces the entry carried over.
    await upload(zid, { 'ADAR.xml': adar('ZID', 'q104q104') })
    expect(await versions()).toEqual(['ZID adar q104q104', 'ZID adr null'])
  })

  it('makes no entry for a file never uploaded', async () => {
    await payload.updateGlobal({
      slug: 'adaptation-data',
      data: { accriteria: { releaseVersion: 'q103q103', uploadedAt } },
    })

    await migrateFrom(async () => {})

    expect((await global()).centerReleases).toEqual([])
  })

  it('goes back with ZID’s releases, each in its own place', async () => {
    await upload(zid, { 'ADAR.xml': adar('ZID', 'q101q101'), 'ADR.xml': adr('ZID', 'q102q102') })
    let rows: unknown[] = []

    await migrateFrom(async () => {
      rows = (
        await pool().query(
          `SELECT adar_release_version, adar_uploaded_by_id, adr_release_version, adr_uploaded_by_id
           FROM adaptation_data`,
        )
      ).rows
    })

    expect(rows).toEqual([
      {
        adar_release_version: 'q101q101',
        adar_uploaded_by_id: zid.id,
        adr_release_version: 'q102q102',
        adr_uploaded_by_id: zid.id,
      },
    ])
  })

  it('does not go back while a release is another center’s, and names each', async () => {
    await upload(zid, { 'ADAR.xml': adar('ZID', 'q101q101') })
    await upload(zyy, { 'ADAR.xml': adar('ZYY', 'q201q201'), 'ADR.xml': adr('ZYY', 'q202q202') })

    await expect(migration.down(args())).rejects.toThrow(
      "These releases are not ZID's: ZYY ADAR.xml; ZYY ADR.xml. Nothing was changed.",
    )
    expect(await versions()).toHaveLength(3)
  })
})
