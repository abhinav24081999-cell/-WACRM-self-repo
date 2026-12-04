import { afterEach, expect, it, vi } from 'vitest'

const { read, social } = vi.hoisted(() => ({ read: vi.fn(), social: vi.fn() }))
vi.mock('./integration-store', () => ({ readMetaIntegration: read, readWhatsAppToken: vi.fn(), readSocialConnection: social }))

import { configuredSources, conversionTarget, metaEventPayload, sendConversion } from '@/lib/conversions/providers'
import { loadConversionSettings } from './integration'

const workspace = '00000000-0000-0000-0000-0000000000b2'
const connections = {
  messenger: { channel: 'messenger', externalId: '42', pageId: '42', label: 'Clinic', accessToken: 'page-token' },
  instagram: { channel: 'instagram', externalId: '1784', pageId: '42', label: '@clinic', accessToken: 'page-token' },
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

function workspaceWithDatasets() {
  read.mockResolvedValue({
    accountId: workspace, liveEnabled: false, health: { tokenScopes: [] },
    messengerDatasetId: '700', messengerTestCode: 'TEST1', instagramDatasetId: '800', instagramTestCode: 'TEST2',
  })
  social.mockImplementation(async (_account: string, channel: 'messenger' | 'instagram') => connections[channel])
}

it("routes Instagram and Messenger events to the workspace's own datasets with its Page token", async () => {
  workspaceWithDatasets()
  const settings = await loadConversionSettings(workspace)
  expect(settings.meta.MESSENGER).toEqual({ dataset: '700', token: 'page-token', businessAccount: '42', testCode: 'TEST1' })
  expect(settings.meta.INSTAGRAM).toEqual({ dataset: '800', token: 'page-token', businessAccount: '1784', testCode: 'TEST2' })
  expect(configuredSources(settings)).toEqual(expect.arrayContaining(['messenger', 'instagram_dm']))
  expect(conversionTarget('instagram_dm', settings)).toBe('800')
})

it('leaves a channel unconfigured without a dataset or a connected account', async () => {
  read.mockResolvedValue({ accountId: workspace, liveEnabled: false, health: { tokenScopes: [] }, instagramDatasetId: '800' })
  social.mockResolvedValue(null)
  const settings = await loadConversionSettings(workspace)
  expect(settings.meta.INSTAGRAM).toBeUndefined()
  expect(settings.meta.MESSENGER).toBeUndefined()
  expect(configuredSources(settings)).toEqual([])
})

it('sends a Messenger Purchase to its dataset and refuses a chat from another Page', async () => {
  workspaceWithDatasets()
  const settings = await loadConversionSettings(workspace)
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
    Response.json({ events_received: 1, fbtrace_id: 'trace' }))
  vi.stubGlobal('fetch', fetch)
  const event = {
    id: 'evt', source: 'messenger', destination: 'Purchase', test_mode: true, attempts: 0, attempt_limit: 5,
    event_time: new Date(Date.now() - 60_000).toISOString(),
    identifiers: { account_id: '42', sender_id: '9001', value: '1500', currency: 'INR' },
  }
  expect(await sendConversion(event, async () => '', settings)).toBe('trace')
  expect(fetch.mock.calls[0][0]).toMatch(/\/700\/events$/)
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer page-token' })
  const body = JSON.parse(String(fetch.mock.calls[0][1]?.body))
  expect(body).toMatchObject({ test_event_code: 'TEST1', data: [metaEventPayload(event)] })
  expect(body.data[0]).toMatchObject({ user_data: { page_id: '42', page_scoped_user_id: '9001' }, messaging_channel: 'messenger' })

  await expect(sendConversion({ ...event, identifiers: { ...event.identifiers, account_id: '43' } }, async () => '', settings))
    .rejects.toMatchObject({ reason: 'meta_business_account_mismatch' })
})

it('sends live events without a Test Events code, and as tests while one is saved', async () => {
  read.mockResolvedValue({
    accountId: workspace, liveEnabled: true, health: { tokenScopes: [] }, messengerDatasetId: '700', instagramDatasetId: '800',
    instagramTestCode: 'TEST2',
  })
  social.mockImplementation(async (_account: string, channel: 'messenger' | 'instagram') => connections[channel])
  const settings = await loadConversionSettings(workspace)
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
    Response.json({ events_received: 1, fbtrace_id: 'trace' }))
  vi.stubGlobal('fetch', fetch)
  const event = {
    id: 'evt', source: 'messenger', destination: 'QualifiedLead', test_mode: false, attempts: 0, attempt_limit: 5,
    event_time: new Date(Date.now() - 60_000).toISOString(), identifiers: { account_id: '42', sender_id: '9001' },
  }
  await sendConversion(event, async () => '', settings)
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).not.toHaveProperty('test_event_code')
  await sendConversion({ ...event, source: 'instagram_dm', identifiers: { account_id: '1784', sender_id: '9001' } }, async () => '', settings)
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({ test_event_code: 'TEST2' })
})

it("lets the workspace's Send to Meta switch pause the env-configured workspace", async () => {
  vi.stubEnv('CONVERSION_FEEDBACK_WORKSPACE_ID', workspace)
  vi.stubEnv('CONVERSION_FEEDBACK_ALLOW_LIVE', 'true')
  try {
    read.mockResolvedValue({ accountId: workspace, liveEnabled: false, health: { tokenScopes: [] } })
    expect((await loadConversionSettings(workspace)).live).toBe(false)
    read.mockResolvedValue(null)
    expect((await loadConversionSettings(workspace)).live).toBe(true)
  } finally {
    vi.unstubAllEnvs()
  }
})
