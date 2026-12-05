import { afterEach, expect, it, vi } from 'vitest'
import { combineHealth, inspectToken, tokenHealth, WHATSAPP_SCOPES, type TokenInspection } from './token-check'

const now = Date.parse('2026-12-04T00:00:00Z')
const token = (over: Partial<TokenInspection> = {}): TokenInspection => ({
  valid: true, type: 'system_user', appId: '123', expiresAt: null, scopes: [...WHATSAPP_SCOPES], ...over,
})
afterEach(() => vi.unstubAllGlobals())

it('reads type, expiry and permissions from debug_token with the app token', async () => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ data: {
    is_valid: true, type: 'SYSTEM_USER', app_id: '123', expires_at: 0, scopes: ['whatsapp_business_messaging'],
  } }))
  vi.stubGlobal('fetch', fetch)
  expect(await inspectToken('123', 'secret', 'EAAB token')).toEqual({
    valid: true, type: 'system_user', appId: '123', expiresAt: null, scopes: ['whatsapp_business_messaging'], targets: {}, error: undefined,
  })
  expect(fetch.mock.calls[0][0]).toContain('debug_token?input_token=EAAB%20token')
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer 123|secret')

  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 190 } }, { status: 400 })))
  await expect(inspectToken('123', 'wrong', 't')).rejects.toThrow('meta_error_190')
})

it('treats a never-expiring System User token with every permission as healthy', () => {
  expect(tokenHealth(token(), WHATSAPP_SCOPES, '123', now)).toEqual({ status: 'ok', problems: [] })
})

it('flags expired and invalid tokens as errors', () => {
  expect(tokenHealth(token({ expiresAt: '2026-12-01T00:00:00Z' }), WHATSAPP_SCOPES, '123', now))
    .toEqual({ status: 'error', problems: ['expired'] })
  expect(tokenHealth(token({ valid: false }), WHATSAPP_SCOPES, '123', now)).toEqual({ status: 'error', problems: ['invalid'] })
})

it('warns about tokens that expire soon, are temporary, miss permissions or belong to another app', () => {
  expect(tokenHealth(token({ expiresAt: '2026-12-06T00:00:00Z' }), WHATSAPP_SCOPES, '123', now).problems).toEqual(['expiring'])
  expect(tokenHealth(token({ type: 'user', expiresAt: '2027-02-01T00:00:00Z' }), WHATSAPP_SCOPES, '123', now).problems)
    .toEqual(['short_lived'])
  expect(tokenHealth(token({ appId: '999', scopes: ['whatsapp_business_messaging'] }), WHATSAPP_SCOPES, '123', now)).toEqual({
    status: 'warning', problems: ['other_app', 'missing:whatsapp_business_management'],
  })
})

it('keeps the worst status across tokens', () => {
  expect(combineHealth([{ status: 'ok', problems: [] }, { status: 'warning', problems: ['expiring'] }]).status).toBe('warning')
  expect(combineHealth([{ status: 'error', problems: ['expired'] }, { status: 'warning', problems: ['expiring'] }]))
    .toEqual({ status: 'error', problems: ['expired', 'expiring'] })
})
