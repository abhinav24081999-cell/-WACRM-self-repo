import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { role, from, upsert, read, waToken } = vi.hoisted(() => ({
  role: vi.fn(), from: vi.fn(), upsert: vi.fn(), read: vi.fn(), waToken: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: role,
  toErrorResponse: () => new Response(null, { status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from }) }))
vi.mock('@/lib/meta/integration-store', () => ({ readMetaIntegration: read, readWhatsAppToken: waToken }))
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

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  role.mockResolvedValue({ accountId: account, userId: 'user' })
  upsert.mockResolvedValue({ error: null })
  from.mockImplementation((table: string) => table === 'whatsapp_config' ? whatsappConfig('555') : { upsert })
  read.mockResolvedValue(null)
})
afterEach(() => vi.unstubAllGlobals())

it('never returns saved secrets, only whether they exist', async () => {
  read.mockResolvedValue({ accountId: account, pageId: '42', appSecret: 'secret-value', pageAccessToken: 'page-token', verifyToken: 'verify', liveEnabled: false })
  const body = await (await GET(new Request('https://crm.example/api/meta/integration'))).json()
  expect(role).toHaveBeenCalledWith('admin')
  expect(body.webhookUrl).toBe(`https://crm.example/api/meta/leads/webhook/${account}`)
  expect(body.saved).toMatchObject({ appSecret: true, pageAccessToken: true, crmAccessToken: false })
  expect(body.whatsappBusinessAccountId).toBe('555')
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
    expect.objectContaining({ source: 'meta_instant_form', stage: 'qualified', delivery: 'automatic', test_mode: true }),
    expect.objectContaining({ source: 'meta_instant_form', stage: 'converted', delivery: 'automatic', test_mode: true }),
  ])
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
