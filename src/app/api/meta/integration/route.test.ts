import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { role, from, upsert, read, waToken, social, autoFix, health } = vi.hoisted(() => ({
  role: vi.fn(), from: vi.fn(), upsert: vi.fn(), read: vi.fn(), waToken: vi.fn(), social: vi.fn(), autoFix: vi.fn(), health: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: role,
  toErrorResponse: () => new Response(null, { status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from }) }))
vi.mock('@/lib/meta/integration-store', () => ({ readMetaIntegration: read, readWhatsAppToken: waToken, readSocialConnection: social }))
vi.mock('@/lib/meta/auto-fix', async () => ({
  ...await vi.importActual<typeof import('@/lib/meta/auto-fix')>('@/lib/meta/auto-fix'), autoFixMeta: autoFix,
}))
vi.mock('@/lib/meta/health', () => ({ checkWorkspaceHealth: health }))
vi.mock('@/lib/whatsapp/encryption', () => ({ encrypt: (value: string) => `enc(${value})` }))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { GET, POST, PUT } from './route'

const account = '00000000-0000-0000-0000-000000000001'
const json = (method: string, body: object) => new Request('https://crm.example/api/meta/integration', {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function whatsappConfig(waba: string | null) {
  const builder = {
    select: () => builder, eq: () => builder, not: () => builder, limit: () => builder,
    maybeSingle: async () => ({ data: waba ? { waba_id: waba } : null, error: null }),
  }
  return builder
}

const remove = { eq: vi.fn() }
const socialTable = {
  upsert, delete: () => remove,
  select: () => ({ eq: () => ({ returns: async () => ({ data: [{ channel: 'messenger', label: 'Clinic' }], error: null }) }) }),
}

beforeEach(() => {
  remove.eq.mockReturnValueOnce(remove).mockResolvedValueOnce({ error: null })
  __resetRateLimitForTests()
  vi.clearAllMocks()
  role.mockResolvedValue({ accountId: account, userId: 'user' })
  upsert.mockResolvedValue({ error: null })
  from.mockImplementation((table: string) => table === 'whatsapp_config' ? whatsappConfig('555')
    : table === 'social_connections' ? socialTable : { upsert })
  read.mockResolvedValue(null)
  social.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllGlobals())

it('never returns saved secrets, only whether they exist', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', appSecret: 'secret-value', pageAccessToken: 'page-token', verifyToken: 'verify', liveEnabled: false })
  const body = await (await GET(new Request('https://crm.example/api/meta/integration'))).json()
  expect(role).toHaveBeenCalledWith('admin')
  expect(body.webhookUrl).toBe(`https://crm.example/api/meta/webhook/${account}`)
  expect(body.saved).toMatchObject({ appSecret: true, pageAccessToken: true, crmAccessToken: false })
  expect(body.whatsappBusinessAccountId).toBe('555')
  expect(body.social).toEqual({ messenger: 'Clinic', instagram: null })
  expect(JSON.stringify(body)).not.toMatch(/secret-value|page-token/)
})

it('encrypts secrets, creates a verify token, and adds the recommended form rules', async () => {
  read.mockResolvedValueOnce(null).mockResolvedValueOnce({ accountId: account, crmDatasetId: '7', crmAccessToken: 'x', liveEnabled: false })
  const response = await PUT(json('PUT', {
    pageId: '42', appSecret: 'abcdef0123456789abcdef', crmDatasetId: '7', crmAccessToken: 'EAAB-token-value-123', pageAccessToken: '',
  }))
  expect(response.status).toBe(204)
  const saved = upsert.mock.calls[0][0]
  expect(saved).toMatchObject({ account_id: account, page_id: '42', app_secret: 'enc(abcdef0123456789abcdef)', crm_dataset_id: '7' })
  expect(saved.verify_token).toMatch(/^enc\(/)
  expect(saved).not.toHaveProperty('page_access_token')
  expect(upsert.mock.calls[1][0]).toEqual([
    ['new', 'Lead'],
    ['interested', 'Interested'],
    ['qualified', 'Qualified Lead'],
    ['in_process', 'InProcess'],
    ['converted', 'Converted'],
    ['junk', 'JunkLead'],
    ['not_interested', 'NotInterested'],
  ].map(([stage, destination]) => ({
    account_id: account, source: 'meta_instant_form', stage, destination,
    delivery: 'automatic', test_mode: false,
  })))
  expect(upsert.mock.calls[1][1]).toMatchObject({ ignoreDuplicates: true })
})

it('rejects malformed fields and a Page another workspace already uses', async () => {
  expect((await PUT(json('PUT', { pageId: 'not-a-number' }))).status).toBe(400)
  upsert.mockResolvedValueOnce({ error: { code: '23505' } })
  const response = await PUT(json('PUT', { pageId: '42' }))
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'page_in_use' })
})

it('subscribes the Page to leadgen with its own token', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token', liveEnabled: false })
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => Response.json(url.includes('?fields=') ? { id: '42', name: 'Clinic' } : { success: true }))
  vi.stubGlobal('fetch', fetch)
  const body = await (await POST(json('POST', { action: 'subscribe_page' }))).json()
  expect(body).toEqual({ subscribed: true, pageName: 'Clinic' })
  expect(fetch.mock.calls[0][0]).toMatch(/\/42\/subscribed_apps\?subscribed_fields=leadgen$/)
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer page-token' } })
})

it('preserves Messenger webhook subscriptions when Lead Forms is connected afterwards', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token' })
  social.mockResolvedValue({ externalId: '42' })
  const fetch = vi.fn(async (url: string) => Response.json(url.includes('?fields=') ? { id: '42' } : { success: true }))
  vi.stubGlobal('fetch', fetch)
  expect((await POST(json('POST', { action: 'subscribe_page' }))).ok).toBe(true)
  expect(fetch.mock.calls[0][0]).toContain('subscribed_fields=messages,messaging_postbacks,messaging_referrals,leadgen')
})

it('finds the WhatsApp dataset with the WhatsApp token and adds the Qualified and Purchase rules', async () => {
  waToken.mockResolvedValue('wa-token')
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id: '999' })))
  const body = await (await POST(json('POST', { action: 'whatsapp_dataset' }))).json()
  expect(body).toEqual({ whatsappBusinessAccountId: '555', whatsappDatasetId: '999' })
  expect(waToken).toHaveBeenCalledWith(account, '555')
  expect(upsert.mock.calls[0][0]).toMatchObject({ whatsapp_business_account_id: '555', whatsapp_dataset_id: '999' })
  expect(upsert.mock.calls[1][0]).toEqual([
    expect.objectContaining({ source: 'whatsapp', stage: 'qualified', destination: 'QualifiedLead' }),
    expect.objectContaining({ source: 'whatsapp', stage: 'converted', destination: 'Purchase' }),
  ])
})

it('reports Meta errors without saving anything', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'bad', liveEnabled: false })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 190, message: 'Invalid token' } }, { status: 400 })))
  const response = await POST(json('POST', { action: 'subscribe_page' }))
  expect(response.status).toBe(502)
  expect(await response.json()).toEqual({ error: 'meta_error_190', detail: 'Invalid token' })
  expect(upsert).not.toHaveBeenCalled()
})

it('saves the workspace Meta app ID and refuses an app another workspace uses', async () => {
  expect((await PUT(json('PUT', { appId: '1234567890' }))).status).toBe(204)
  expect(upsert.mock.calls[0][0]).toMatchObject({ app_id: '1234567890', app_name: null })
  expect((await PUT(json('PUT', { appId: 'abc' }))).status).toBe(400)
  upsert.mockResolvedValueOnce({ error: { code: '23505', message: 'duplicate key value violates unique constraint "meta_lead_integrations_app_idx"' } })
  const response = await PUT(json('PUT', { appId: '1234567890' }))
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'app_in_use' })
})

it('checks the app ID and secret with an app token and remembers the app name', async () => {
  read.mockResolvedValue({ accountId: account, appId: '111', appSecret: 'app-secret-value', liveEnabled: false, health: { tokenScopes: [] } })
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ id: '111', name: 'Clinic CRM' }))
  vi.stubGlobal('fetch', fetch)
  const body = await (await POST(json('POST', { action: 'check' }))).json()
  expect(body.app).toBe('ok')
  expect(fetch.mock.calls[0][0]).toMatch(/\/111\?fields=id,name$/)
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer 111|app-secret-value' })
  expect(upsert.mock.calls[0][0]).toMatchObject({ account_id: account, app_name: 'Clinic CRM' })

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 101, message: 'Invalid client_id' } }, { status: 400 })))
  expect((await (await POST(json('POST', { action: 'check' }))).json()).app).toBe('meta_error_101')
  read.mockResolvedValue(null)
  expect((await (await POST(json('POST', { action: 'check' }))).json()).app).toBe('missing')
})

it('returns the app ID and health without any secret', async () => {
  read.mockResolvedValue({ accountId: account, appId: '111', appName: 'Clinic CRM', appSecret: 'hidden-secret', liveEnabled: false,
    health: { tokenScopes: ['whatsapp_business_messaging'], status: 'ok', whatsappWebhookAt: '2026-12-03T10:00:00Z' } })
  const body = await (await GET(new Request('https://crm.example/api/meta/integration'))).json()
  expect(body).toMatchObject({ appId: '111', appName: 'Clinic CRM', saved: { appSecret: true },
    health: { status: 'ok', tokenScopes: ['whatsapp_business_messaging'], whatsappWebhookAt: '2026-12-03T10:00:00Z' } })
  expect(JSON.stringify(body)).not.toContain('hidden-secret')
})

it('connects the Page and its linked Instagram account with the saved Page token', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token', appSecret: 's', liveEnabled: false })
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => url.includes('subscribed_apps')
    ? Response.json({ success: true })
    : Response.json({ id: '42', name: 'Clinic', instagram_business_account: { id: '1784', username: 'clinic.in' } }))
  vi.stubGlobal('fetch', fetch)
  const response = await POST(json('POST', { action: 'connect_social' }))
  expect(await response.json()).toEqual({ messenger: 'Clinic', instagram: '@clinic.in' })
  expect(fetch.mock.calls[1][0]).toContain('42/subscribed_apps?subscribed_fields=messages,messaging_postbacks,messaging_referrals,leadgen')
  expect(upsert.mock.calls[0][0]).toEqual([
    expect.objectContaining({ channel: 'messenger', external_id: '42', label: 'Clinic', access_token: 'enc(page-token)' }),
    expect.objectContaining({ channel: 'instagram', external_id: '1784', page_id: '42', label: '@clinic.in' }),
  ])

  upsert.mockResolvedValueOnce({ error: { code: '23505' } })
  expect(await (await POST(json('POST', { action: 'connect_social' }))).json()).toEqual({ error: 'social_in_use' })
})

it('drops the Instagram connection when the Page has no linked account', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token', appSecret: 's', liveEnabled: false })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id: '42', name: 'Clinic' })))
  expect(await (await POST(json('POST', { action: 'connect_social' }))).json()).toEqual({ messenger: 'Clinic', instagram: null })
  expect(upsert.mock.calls[0][0]).toHaveLength(1)
  expect(remove.eq).toHaveBeenCalledWith('channel', 'instagram')
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token', liveEnabled: false })
  expect((await POST(json('POST', { action: 'connect_social' }))).status).toBe(409)
})

const connection = (channel: 'messenger' | 'instagram', externalId: string) =>
  ({ channel, externalId, pageId: '42', label: 'x', accessToken: 'page-token' })

it('finds the Messenger and Instagram datasets with the Page token and adds their rules', async () => {
  social.mockImplementation(async (_account: string, channel: 'messenger' | 'instagram') =>
    connection(channel, channel === 'messenger' ? '42' : '1784'))
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url =>
    Response.json({ id: url.includes('/42/') ? '700' : '800' }))
  vi.stubGlobal('fetch', fetch)
  const body = await (await POST(json('POST', { action: 'social_datasets' }))).json()
  expect(body).toEqual({ messengerDatasetId: '700', instagramDatasetId: '800' })
  expect(fetch.mock.calls.map(call => call[0])).toEqual([expect.stringMatching(/\/42\/dataset$/), expect.stringMatching(/\/1784\/dataset$/)])
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer page-token' } })
  expect(upsert.mock.calls[0][0]).toMatchObject({ messenger_dataset_id: '700', instagram_dataset_id: '800' })
  expect(upsert.mock.calls[1][0]).toEqual([
    expect.objectContaining({ source: 'messenger', stage: 'qualified', destination: 'QualifiedLead', test_mode: false }),
    expect.objectContaining({ source: 'messenger', stage: 'converted', destination: 'Purchase' }),
    expect.objectContaining({ source: 'instagram_dm', stage: 'qualified', destination: 'QualifiedLead' }),
    expect.objectContaining({ source: 'instagram_dm', stage: 'converted', destination: 'Purchase' }),
  ])
})

it('needs a connected Instagram or Messenger account before finding datasets', async () => {
  const response = await POST(json('POST', { action: 'social_datasets' }))
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'social_not_connected' })
  expect(upsert).not.toHaveBeenCalled()
})

it('clears the dataset of an Instagram account that is replaced by another', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', pageAccessToken: 'page-token', appSecret: 's', liveEnabled: false,
    messengerDatasetId: '700', instagramDatasetId: '800' })
  social.mockImplementation(async (_account: string, channel: 'messenger' | 'instagram') =>
    connection(channel, channel === 'messenger' ? '42' : '1111'))
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('subscribed_apps') ? Response.json({ success: true })
    : Response.json({ id: '42', name: 'Clinic', instagram_business_account: { id: '1784', username: 'clinic.in' } })))
  await POST(json('POST', { action: 'connect_social' }))
  expect(upsert.mock.calls[1][0]).toMatchObject({ account_id: account, instagram_dataset_id: null })
  expect(upsert.mock.calls[1][0]).not.toHaveProperty('messenger_dataset_id')
})

it('keeps CRM delivery verification separate from app and dataset metadata checks', async () => {
  read.mockResolvedValue({ accountId: account, crmDatasetId: '7', crmAccessToken: 'events-manager-token' })
  const fetch = vi.fn(async () => Response.json({ error: { code: 100 } }, { status: 400 }))
  vi.stubGlobal('fetch', fetch)
  const body = await (await POST(json('POST', { action: 'check' }))).json()
  expect(body.crmDataset).toBe('configured')
  expect(fetch).not.toHaveBeenCalled()
})

it('reports the WhatsApp account, its dataset link and the dataset read separately, without creating anything', async () => {
  read.mockResolvedValue({ accountId: account, whatsappBusinessAccountId: '555', whatsappDatasetId: '999',
    whatsappAccessToken: 'wa-token', liveEnabled: false })
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url =>
    url.endsWith('/555?fields=id') ? Response.json({ id: '555' })
      : url.endsWith('/555/dataset') ? Response.json({ id: '999' })
        : Response.json({ error: { code: 100, error_subcode: 33, message: 'Unsupported get request' } }, { status: 400 }))
  vi.stubGlobal('fetch', fetch)
  const body = await (await POST(json('POST', { action: 'check' }))).json()
  expect(body).toMatchObject({ whatsappAccount: 'ok', whatsappLink: 'ok', whatsappDataset: 'meta_error_100_33' })
  expect(fetch.mock.calls.every(call => !call[1]?.method || call[1].method === 'GET')).toBe(true)
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer wa-token' })
  expect(upsert).not.toHaveBeenCalled()

  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/dataset') ? { data: [{ id: '123' }] } : { id: '1' })))
  expect((await (await POST(json('POST', { action: 'check' }))).json()).whatsappLink).toBe('other_dataset_123')
})

it('also checks the WhatsApp connection token when a dedicated token is saved', async () => {
  read.mockResolvedValue({ accountId: account, whatsappBusinessAccountId: '555', whatsappDatasetId: '999',
    whatsappAccessToken: 'dedicated-token', liveEnabled: false })
  waToken.mockResolvedValue('connection-token')
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
    (init?.headers as Record<string, string>).Authorization === 'Bearer connection-token' ? Response.json({ id: '999' })
      : Response.json({ error: { code: 200 } }, { status: 403 })))
  const body = await (await POST(json('POST', { action: 'check' }))).json()
  expect(body).toMatchObject({ whatsappLink: 'meta_error_200', whatsappConnectionLink: 'ok' })
  expect(JSON.stringify(body)).not.toMatch(/dedicated-token|connection-token/)

  read.mockResolvedValue({ accountId: account, whatsappBusinessAccountId: '555', whatsappDatasetId: '999', liveEnabled: false })
  expect((await (await POST(json('POST', { action: 'check' }))).json())).not.toHaveProperty('whatsappConnectionLink')
})

it('fixes what it can, checks again and returns a prompt without secrets for the rest', async () => {
  read.mockResolvedValue({ accountId: account, appId: '111', appSecret: 'app-secret-value', pageId: '42',
    pageAccessToken: 'page-token-value', verifyToken: 'verify-value', liveEnabled: true, health: { tokenScopes: [] } })
  autoFix.mockResolvedValue([{ id: 'app', status: 'ok' }, { id: 'pageWebhook', status: 'failed', code: 'meta_error_200' }])
  health.mockResolvedValue({ ok: true, status: 'ok', problems: [], tokens: {} })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id: '111', name: 'App' })))
  const response = await POST(json('POST', { action: 'fix' }))
  const body = await response.json()
  expect(autoFix).toHaveBeenCalledWith(account, expect.objectContaining({ appId: '111' }), `https://crm.example/api/meta/webhook/${account}`)
  expect(body.steps).toHaveLength(2)
  expect(body.prompt).toContain('pageWebhook: failed - meta_error_200')
  expect(JSON.stringify(body)).not.toMatch(/secret-value|token-value|verify-value/)
})
