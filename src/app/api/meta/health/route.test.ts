import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ role: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({ requireRole: m.role, toErrorResponse: () => new Response(null, { status: 403 }) }))
vi.mock('@/lib/meta/integration-store', () => ({ readMetaIntegration: m.read }))

import { GET } from './route'

beforeEach(() => vi.clearAllMocks())

it('returns the saved health to workspace admins without secrets', async () => {
  m.role.mockResolvedValue({ accountId: 'a' })
  m.read.mockResolvedValue({ appSecret: 'app-secret-value', pageAccessToken: 'page-token-value', liveEnabled: false,
    health: { status: 'warning', error: 'whatsapp:expiring,page:missing:pages_messaging', checkedAt: '2026-12-04T03:30:00Z', tokenScopes: [] } })
  const response = await GET()
  expect(m.role).toHaveBeenCalledWith('admin')
  const body = await response.json()
  expect(body).toEqual({ status: 'warning', problems: ['whatsapp:expiring', 'page:missing:pages_messaging'], checkedAt: '2026-12-04T03:30:00Z' })
  expect(JSON.stringify(body)).not.toMatch(/secret-value|token-value/)
})

it('is refused for agents', async () => {
  m.role.mockRejectedValue(new Error('forbidden'))
  expect((await GET()).status).toBe(403)
})
