import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ role: vi.fn(), read: vi.fn(), waToken: vi.fn(), saveHealth: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({ requireRole: m.role, toErrorResponse: () => new Response(null, { status: 403 }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: m.from }) }))
vi.mock('@/lib/meta/integration-store', () => ({ readMetaIntegration: m.read, readWhatsAppToken: m.waToken, saveMetaHealth: m.saveHealth }))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { GET, POST } from './route'

const account = '00000000-0000-0000-0000-0000000000a1'
let whatsapp: object | null = null
let social: object[] = []

function table(name: string) {
  const builder = {
    select: () => builder, eq: () => builder, limit: () => builder,
    maybeSingle: async () => ({ data: name === 'whatsapp_config' ? whatsapp : null, error: null }),
    returns: async () => ({ data: social, error: null }),
  }
  return builder
}

const full = {
  accountId: account, appId: '123', appName: 'Clinic CRM', appSecret: 'app-secret-value', verifyToken: 'verify-value',
  pageId: '42', pageAccessToken: 'page-token-value', crmDatasetId: '7', crmAccessToken: 'crm-token-value', liveEnabled: true,
  health: { status: 'ok', tokenType: 'system_user', tokenScopes: [], checkedAt: '2026-12-03T00:00:00Z', whatsappWebhookAt: '2026-12-03T00:00:00Z' },
}
const check = () => POST(new Request('https://crm.example/api/meta/connection', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'check_tokens' }),
}))

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  m.role.mockResolvedValue({ accountId: account, userId: 'user' })
  m.from.mockImplementation(table)
  m.read.mockResolvedValue(null)
  whatsapp = null
  social = []
})
afterEach(() => vi.unstubAllGlobals())

it('shows every step as not started for a new workspace', async () => {
  const body = await (await GET(new Request('https://crm.example/api/meta/connection'))).json()
  expect(m.role).toHaveBeenCalledWith('admin')
  expect(body.steps.map((step: { id: string; status: string }) => [step.id, step.status])).toEqual([
    ['app', 'todo'], ['token', 'todo'], ['whatsapp', 'todo'], ['webhook', 'todo'], ['page', 'todo'], ['conversions', 'todo'],
  ])
})

it('marks a fully set up workspace done without returning any secret', async () => {
  m.read.mockResolvedValue(full)
  whatsapp = { phone_number_id: '111', waba_id: '999', status: 'connected' }
  social = [{ channel: 'messenger', label: 'Clinic' }, { channel: 'instagram', label: '@clinic' }]
  const body = await (await GET(new Request('https://crm.example/api/meta/connection'))).json()
  expect(body.steps.every((step: { status: string }) => step.status === 'done')).toBe(true)
  expect(body.steps[3].detail.url).toBe(`https://crm.example/api/meta/webhook/${account}`)
  expect(JSON.stringify(body)).not.toMatch(/app-secret-value|page-token-value|crm-token-value/)
})

it('lists saved token problems on the token step', async () => {
  m.read.mockResolvedValue({ ...full, health: { status: 'warning', tokenScopes: [], error: 'page:missing:pages_messaging,whatsapp:expiring' } })
  const body = await (await GET(new Request('https://crm.example/api/meta/connection'))).json()
  expect(body.steps[1]).toMatchObject({ status: 'attention', problems: ['page:missing:pages_messaging', 'whatsapp:expiring'] })
})

it('checks both tokens with the workspace app and saves the result', async () => {
  m.read.mockResolvedValue(full)
  whatsapp = { phone_number_id: '111', waba_id: '999', status: 'connected' }
  m.waToken.mockResolvedValue('wa-token')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({ data: url.includes('wa-token')
    ? { is_valid: true, type: 'SYSTEM_USER', app_id: '123', expires_at: 0, scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'] }
    : { is_valid: true, type: 'PAGE', app_id: '123', expires_at: 0, scopes: ['pages_show_list'] } })))
  const result = await (await check()).json()
  expect(result.status).toBe('warning')
  expect(m.waToken).toHaveBeenCalledWith(account, '999')
  expect(m.saveHealth).toHaveBeenCalledWith(account, expect.objectContaining({
    tokenType: 'system_user', tokenExpiresAt: null, status: 'warning',
    error: 'page:missing:pages_manage_metadata,page:missing:leads_retrieval,page:missing:pages_messaging',
  }))
})

it('needs the workspace app before checking tokens', async () => {
  m.read.mockResolvedValue({ ...full, appSecret: undefined })
  expect(await (await check()).json()).toEqual({ error: 'app_not_configured' })
  expect(m.saveHealth).not.toHaveBeenCalled()
})
