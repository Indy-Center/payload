import type { Payload } from 'payload'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '@/payload-types'
import { callEndpoint, resetDatabase, testPayload } from '../courseware/helpers'
import { scenarioUrl, stubScenarios, vnasServes } from './vnas-stub'

let payload: Payload
let cmsAdmin: User

const account = (email: string, roles: User['roles'] = []) =>
  payload.create({ collection: 'users', data: { email, password: 'example-password', roles } })

/** The ATCTrainer scenarios list's "Sync from vNAS", pressed by this account, or by nobody. */
const pressSync = (user?: User) =>
  callEndpoint(payload, '/vnas/scenarios/sync', { method: 'post', token: null, user })

async function stored() {
  const { docs } = await payload.find({
    collection: 'atctrainer-scenarios',
    pagination: false,
    depth: 0,
  })
  return docs
}

beforeAll(async () => {
  payload = await testPayload()
})

beforeEach(async () => {
  await resetDatabase(payload)
  cmsAdmin = await account('cms-admin@example.com', ['cms:admin'])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the button above the ATCTrainer scenarios', () => {
  it('syncs for the CMS admin, and says what changed', async () => {
    vnasServes(stubScenarios())
    expect(await pressSync(cmsAdmin)).toEqual({
      status: 200,
      body: { added: 3, changed: 0, removed: 0 },
    })
    expect(await stored()).toHaveLength(3)

    const [ground, approach] = stubScenarios()
    vnasServes([{ ...ground, name: 'Made-up Ground, Renamed' }, approach])
    expect(await pressSync(cmsAdmin)).toEqual({
      status: 200,
      body: { added: 0, changed: 1, removed: 1 },
    })
  })

  it('refuses a request with nobody signed in, without calling vNAS', async () => {
    const vnas = vnasServes(stubScenarios())

    expect((await pressSync()).status).toBe(401)
    expect(vnas).not.toHaveBeenCalled()
  })

  it.each<[string, User['roles']]>([
    ['a training admin', ['training:admin']],
    ['a lead', ['training:lead']],
    ['an account with no role', []],
  ])('refuses %s, without calling vNAS', async (_, roles) => {
    const user = await account('someone@example.com', roles)
    const vnas = vnasServes(stubScenarios())

    expect(await pressSync(user)).toEqual({
      status: 403,
      body: { errors: [{ message: 'Only a CMS admin may sync scenarios from vNAS.' }] },
    })
    expect(vnas).not.toHaveBeenCalled()
  })

  it('answers 502 when vNAS is unusable, and nothing changed', async () => {
    vnasServes(stubScenarios())
    await pressSync(cmsAdmin)
    const before = await stored()
    const renamed = stubScenarios()
    renamed[0].name = 'Made-up Ground, Renamed'
    // `vnasServes` restores every mock, so the logger is quietened after each.
    const quietErrors = () => vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

    vnasServes(renamed, {
      [scenarioUrl('made-up-center')]: () => new Response('Unavailable', { status: 503 }),
    })
    quietErrors()
    expect(await pressSync(cmsAdmin)).toEqual({
      status: 502,
      body: { errors: [{ message: 'vNAS answered 503. Nothing was changed.' }] },
    })

    vnasServes([])
    quietErrors()
    expect(await pressSync(cmsAdmin)).toEqual({
      status: 502,
      body: {
        errors: [{ message: 'vNAS listed no scenarios for ZID. Nothing was changed.' }],
      },
    })
    expect(await stored()).toEqual(before)
  })

  it('answers 500 when the scenarios cannot be saved', async () => {
    vnasServes(stubScenarios())
    vi.spyOn(payload, 'create').mockRejectedValue(new Error('No room.'))
    vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

    expect(await pressSync(cmsAdmin)).toEqual({
      status: 500,
      body: {
        errors: [{ message: 'The sync could not be saved: No room. Nothing was changed.' }],
      },
    })
  })
})

describe('the nightly sync', () => {
  const runNightly = async () => {
    const job = await payload.jobs.queue({
      task: 'syncAtctrainerScenarios',
      input: {},
      queue: 'daily',
    })
    const { jobStatus } = await payload.jobs.run({ queue: 'daily' })
    return jobStatus?.[job.id]?.status
  }

  it('is scheduled ten minutes after the positions, and syncs as the button does', async () => {
    const schedule = (task: string) =>
      payload.config.jobs.tasks!.find(({ slug }) => slug === task)!.schedule
    expect(schedule('syncPositions')).toEqual([{ cron: '0 0 9 * * *', queue: 'daily' }])
    expect(schedule('syncAtctrainerScenarios')).toEqual([{ cron: '0 10 9 * * *', queue: 'daily' }])

    vnasServes(stubScenarios())
    expect(await runNightly()).toBe('success')
    expect(await stored()).toHaveLength(3)
  })

  it('fails the job and changes nothing when vNAS is unusable', async () => {
    vnasServes([])
    vi.spyOn(payload.logger, 'error').mockImplementation(() => {})

    expect(await runNightly()).toBe('error-reached-max-retries')
    expect(await stored()).toEqual([])
  })
})
