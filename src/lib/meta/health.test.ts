import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ read: vi.fn(), waToken: vi.fn(), save: vi.fn(), phone: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: m.from }) }))
vi.mock('./integration-store', () => ({ readMetaIntegration: m.read, readWhatsAppToken: m.waToken, saveMetaHealth: m.save }))
vi.mock('@/lib/whatsapp/meta-api', async () => ({
  ...await vi.importActual<typeof import('@/lib/whatsapp/meta-api')>('@/lib/whatsapp/meta-api'), getPhoneNumberHealth: m.phone,
}))

import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { checkWorkspaceHealth } from './health'

const account = '00000000-0000-0000-0000-0000000000a1'
const now = Date.parse('2026-12-04T00:00:00Z')
let replies = 0
const allScopes = ['whatsapp_business_management', 'whatsapp_business_messaging']

function table(name: string) {
  const builder = {
    select: () => builder, eq: () => builder, limit: () => builder, gte: async () => ({ count: replies, error: null }),
    maybeSingle: async () => ({
      data: name === 'whatsapp_config' ? { phone_number_id: '111', waba_id: '999', status: 'connected' } : null, error: null,
    }),
  }
  return builder
}
const debug = (data: object) => vi.fn(async () => Response.json({ data: { is_valid: true, type: 'SYSTEM_USER', app_id: '123', expires_at: 0, scopes: allScopes, ...data } }))

beforeEach(() => {
  vi.clearAllMocks()
  replies = 0
  m.from.mockImplementation(table)
  m.read.mockResolvedValue({ accountId: account, appId: '123', appSecret: 'secret', liveEnabled: false,
    health: { tokenScopes: [], whatsappWebhookAt: '2026-12-03T00:00:00Z' } })
  m.waToken.mockResolvedValue('wa-token')
  m.phone.mockResolvedValue({ id: '111', quality_rating: 'GREEN' })
  vi.stubGlobal('fetch', debug({}))
})
afterEach(() => vi.unstubAllGlobals())

it('saves a healthy workspace as ok', async () => {
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ ok: true, status: 'ok', problems: [] })
  expect(m.save).toHaveBeenCalledWith(account, expect.objectContaining({ status: 'ok', error: null, tokenType: 'system_user' }))
})

it('warns when the number quality is RED', async () => {
  m.phone.mockResolvedValue({ id: '111', quality_rating: 'RED' })
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ status: 'warning', problems: ['whatsapp:quality_red'] })
})

it('flags an invalid token found while reading the number', async () => {
  m.phone.mockRejectedValue(new MetaApiError('bad', { code: 190, httpStatus: 401 }))
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ status: 'error', problems: ['whatsapp:invalid'] })
})

it('warns about silent webhooks only when replies went out', async () => {
  m.read.mockResolvedValue({ accountId: account, appId: '123', appSecret: 'secret', liveEnabled: false, health: { tokenScopes: [] } })
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ status: 'ok' })
  replies = 3
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ status: 'warning', problems: ['webhook:no_recent_delivery'] })
})

it('reports an expired token as an error', async () => {
  vi.stubGlobal('fetch', debug({ is_valid: false, expires_at: Math.floor(now / 1000) - 60 }))
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({ status: 'error', problems: ['whatsapp:expired'] })
  expect(m.phone).not.toHaveBeenCalled()
})

it('saves a rejected app secret as an error, but not a Meta outage', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 190 } }, { status: 400 })))
  expect(await checkWorkspaceHealth(account, now)).toEqual({ ok: false, error: 'meta_error_190' })
  expect(m.save).toHaveBeenCalledWith(account, expect.objectContaining({ status: 'error', error: 'app:rejected' }))
  m.save.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
  expect(await checkWorkspaceHealth(account, now)).toEqual({ ok: false, error: 'meta_unreachable' })
  expect(m.save).not.toHaveBeenCalled()
})

it('needs the workspace app', async () => {
  m.read.mockResolvedValue({ accountId: account, liveEnabled: false, health: { tokenScopes: [] } })
  expect(await checkWorkspaceHealth(account, now)).toEqual({ ok: false, error: 'app_not_configured' })
})

it('asks for the WhatsApp events permission once a WhatsApp dataset is saved', async () => {
  m.read.mockResolvedValue({ accountId: account, appId: '123', appSecret: 'secret', liveEnabled: true, whatsappDatasetId: '900',
    health: { tokenScopes: [], whatsappWebhookAt: '2026-12-03T00:00:00Z' } })
  expect(await checkWorkspaceHealth(account, now)).toMatchObject({
    problems: expect.arrayContaining(['whatsapp:missing:whatsapp_business_manage_events']),
  })
})
