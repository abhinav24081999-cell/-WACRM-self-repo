import { beforeEach, afterEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ waToken: vi.fn(), social: vi.fn(), inspect: vi.fn(), update: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const builder = {
        select: () => builder, eq: () => builder, not: () => builder, limit: () => builder,
        maybeSingle: async () => ({ data: { waba_id: '555' }, error: null }),
        update: (values: object) => { m.update(table, values); return { eq: async () => ({ error: null }) } },
      }
      return builder
    },
  }),
}))
vi.mock('./integration-store', () => ({ readWhatsAppToken: m.waToken, readSocialConnection: m.social }))
vi.mock('./token-check', () => ({ inspectToken: m.inspect }))

import { autoFixMeta, buildFixPrompt } from './auto-fix'

const account = '00000000-0000-0000-0000-0000000000a1'
const callback = `https://crm.example/api/meta/webhook/${account}`
const row = {
  accountId: account, appId: '111', appSecret: 'app-secret-value', verifyToken: 'verify-value', pageId: '42',
  pageAccessToken: 'page-token-value', whatsappBusinessAccountId: '555', whatsappDatasetId: '999', liveEnabled: true,
  health: { tokenScopes: [] },
}
type Call = { url: string; method: string; body?: string }
// The workspace's own callback refuses the random verify token of the reachability check.
const echo = (url: string) => url.startsWith(callback) && new URL(url).searchParams.get('hub.verify_token') !== 'verify-value'
  ? new Response(null, { status: 403 }) : undefined
let calls: Call[] = []
let respond: (call: Call) => unknown

beforeEach(() => {
  vi.clearAllMocks()
  calls = []
  m.waToken.mockResolvedValue('connection-token-value')
  m.social.mockResolvedValue({ channel: 'messenger', externalId: '42' })
  m.inspect.mockResolvedValue({ appId: '111' })
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString()
    const answer = echo(url)
    if (answer) return answer
    const call = { url, method: init?.method ?? 'GET', body: init?.body?.toString() }
    calls.push(call)
    const result = respond(call)
    return result instanceof Response ? result : Response.json(result)
  }))
})
afterEach(() => vi.unstubAllGlobals())

it('points the app, the business account and the Page at the workspace callback, keeping existing fields', async () => {
  respond = ({ url, method }) => method === 'POST' ? { success: true }
    : url.includes('/111/subscriptions') ? { data: [
      { object: 'whatsapp_business_account', callback_url: 'https://crm.example/api/whatsapp/webhook', active: true, fields: [{ name: 'messages' }, { name: 'message_template_status_update' }] },
    ] }
      : url.includes('/555/subscribed_apps') ? { data: [{ whatsapp_business_api_data: { id: '111' }, override_callback_uri: 'https://old.example/hook' }] }
        : url.includes('/42/subscribed_apps') ? { data: [] }
          : { id: '111' }
  const steps = await autoFixMeta(account, row, callback)
  expect(steps).toEqual([
    { id: 'app', status: 'ok' }, { id: 'callback', status: 'ok' }, { id: 'whatsappWebhook', status: 'fixed' }, { id: 'wabaSubscription', status: 'fixed' },
    { id: 'pageWebhook', status: 'fixed' }, { id: 'pageSubscription', status: 'fixed' },
  ])
  const posts = calls.filter(call => call.method === 'POST')
  const whatsapp = new URLSearchParams(posts[0].body)
  expect(whatsapp.get('object')).toBe('whatsapp_business_account')
  expect(whatsapp.get('callback_url')).toBe(callback)
  expect(whatsapp.get('fields')).toBe('messages,message_template_status_update')
  expect(JSON.parse(posts[1].body!)).toEqual({ override_callback_uri: callback, verify_token: 'verify-value' })
  expect(new URLSearchParams(posts[2].body).get('fields')).toBe('leadgen,messages,messaging_postbacks,messaging_referrals')
  expect(posts[3].url).toContain('/42/subscribed_apps?subscribed_fields=leadgen,messages,messaging_postbacks,messaging_referrals')
  expect(JSON.stringify(steps)).not.toMatch(/secret-value|token-value|verify-value/)
})

it('changes nothing that already works', async () => {
  respond = ({ url }) => url.includes('/111/subscriptions') ? { data: [
    { object: 'whatsapp_business_account', callback_url: callback, active: true, fields: [{ name: 'messages' }] },
    { object: 'page', callback_url: callback, active: true, fields: ['leadgen', ...['messages', 'messaging_postbacks', 'messaging_referrals']].map(name => ({ name })) },
  ] }
    : url.includes('/555/subscribed_apps') ? { data: [{ whatsapp_business_api_data: { id: '111' } }] }
      : url.includes('/42/subscribed_apps') ? { data: [{ id: '111', subscribed_fields: ['leadgen', 'messages', 'messaging_postbacks', 'messaging_referrals'] }] }
        : { id: '111' }
  expect((await autoFixMeta(account, row, callback)).every(step => step.status === 'ok')).toBe(true)
  expect(calls.some(call => call.method === 'POST')).toBe(false)
})

it('never subscribes another app with a token that was issued for it', async () => {
  m.inspect.mockResolvedValue({ appId: '999999' })
  respond = ({ url, method }) => method === 'POST' ? { success: true }
    : url.includes('/subscribed_apps') ? { data: [] } : url.includes('/subscriptions') ? { data: [] } : { id: '111' }
  const steps = await autoFixMeta(account, row, callback)
  expect(steps).toContainEqual({ id: 'wabaSubscription', status: 'failed', code: 'other_app' })
  expect(steps).toContainEqual({ id: 'pageSubscription', status: 'failed', code: 'other_app' })
  expect(calls.filter(call => call.method === 'POST' && call.url.includes('subscribed_apps'))).toHaveLength(0)
})

it('removes a dedicated WhatsApp token only when the connection token reads the saved dataset', async () => {
  const dedicated = { ...row, whatsappAccessToken: 'dedicated-token-value' }
  const auth = (init?: RequestInit) => (init?.headers as Record<string, string>).Authorization
  const datasetReply = (ok: boolean) => vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString()
    return echo(url) ?? (url.endsWith('/555/dataset')
      ? auth(init) === 'Bearer dedicated-token-value' ? Response.json({ error: { code: 200 } }, { status: 403 })
        : ok ? Response.json({ id: '999' }) : Response.json({ id: '123' })
      : Response.json(url.includes('subscri') ? { data: [] } : { id: '111', success: true }))
  })
  vi.stubGlobal('fetch', datasetReply(true))
  expect(await autoFixMeta(account, dedicated, callback)).toContainEqual({ id: 'whatsappToken', status: 'fixed' })
  expect(m.update).toHaveBeenCalledWith('meta_lead_integrations', expect.objectContaining({ whatsapp_access_token: null }))

  m.update.mockClear()
  vi.stubGlobal('fetch', datasetReply(false))
  expect(await autoFixMeta(account, dedicated, callback)).toContainEqual({ id: 'whatsappToken', status: 'failed', code: 'meta_error_200' })
  expect(m.update).not.toHaveBeenCalled()
})

it('stops when the app itself is rejected', async () => {
  respond = () => new Response(JSON.stringify({ error: { code: 101 } }), { status: 400 })
  expect(await autoFixMeta(account, row, callback)).toEqual([{ id: 'app', status: 'failed', code: 'meta_error_101' }])
})

it('writes a prompt with IDs and codes only, or none when everything works', () => {
  const health = { ok: true as const, status: 'ok' as const, problems: [], tokens: {} }
  expect(buildFixPrompt({ accountId: account, row, webhookUrl: callback, steps: [{ id: 'app', status: 'ok' }],
    checks: { app: 'ok', crmDataset: 'configured' }, health })).toBeNull()
  const prompt = buildFixPrompt({ accountId: account, row: { ...row, whatsappAccessToken: 'dedicated-token-value' }, webhookUrl: callback,
    steps: [{ id: 'pageWebhook', status: 'failed', code: 'meta_error_100_33' }],
    checks: { whatsappAccount: 'meta_error_100_33' }, health: { ...health, status: 'error', problems: ['whatsapp:inspect:meta_error_100'] } })!
  expect(prompt).toContain('Meta app ID: 111')
  expect(prompt).toContain('pageWebhook: failed - meta_error_100_33 (the token cannot see this object')
  expect(prompt).toContain('whatsapp:inspect:meta_error_100')
  expect(prompt).not.toMatch(/secret-value|token-value|verify-value/)
})

it('checks the callback first and asks Meta for nothing when it is unreachable', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString()
    calls.push({ url, method: init?.method ?? 'GET' })
    if (url.startsWith(callback)) return new Response('Authentication Required', { status: 401 })
    return Response.json(url.includes('subscribed_apps') ? { data: [] } : { id: '111' })
  }))
  const steps = await autoFixMeta(account, row, callback)
  expect(steps).toContainEqual({ id: 'callback', status: 'failed', code: 'callback_http_401' })
  expect(steps).toContainEqual({ id: 'pageWebhook', status: 'failed', code: 'callback_not_verified' })
  expect(steps).toContainEqual({ id: 'wabaSubscription', status: 'failed', code: 'callback_not_verified' })
  expect(calls.some(call => call.method === 'POST' && !call.url.includes('/42/subscribed_apps'))).toBe(false)
  const prompt = buildFixPrompt({ accountId: account, row, webhookUrl: callback, webhookUrlSource: 'site_url', steps,
    checks: {}, health: { ok: true, status: 'ok', problems: [], tokens: {} } })!
  expect(prompt).toContain('Callback URL taken from: NEXT_PUBLIC_SITE_URL')
  expect(prompt).toContain('callback_http_401 (the callback URL did not answer like the WACRM webhook route')
  expect(prompt).not.toContain('verify-value')
  expect(calls.find(call => call.url.startsWith(callback))?.url).not.toContain('verify-value')
})
