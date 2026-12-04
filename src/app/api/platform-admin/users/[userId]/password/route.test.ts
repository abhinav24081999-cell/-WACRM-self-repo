import { beforeEach, expect, it, vi } from 'vitest'

const { owner, denied, reset } = vi.hoisted(() => ({ owner: vi.fn(), denied: vi.fn(), reset: vi.fn() }))
vi.mock('@/lib/auth/platform-admin', () => ({ getPlatformOwner: owner, isSharedPreview: () => false }))
vi.mock('@/lib/auth/password-reset', () => ({ platformResetDenied: denied, resetPassword: reset }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const builder = {
        select: () => builder, eq: () => builder,
        maybeSingle: async () => ({ data: { account_id: 'acc', email: 'client@example.com' }, error: null }),
      }
      return builder
    },
  }),
}))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

const actor = '00000000-0000-0000-0000-000000000001'
const target = '00000000-0000-0000-0000-000000000002'
const call = () => POST(new Request('https://crm.example', { method: 'POST' }), { params: Promise.resolve({ userId: target }) })

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  owner.mockResolvedValue({ id: actor })
  denied.mockResolvedValue(null)
  reset.mockResolvedValue('temp-password')
})

it("lets a platform owner reset any user's password", async () => {
  const response = await call()
  expect(reset).toHaveBeenCalledWith(target, { id: actor, kind: 'platform', accountId: 'acc' })
  expect(await response.json()).toEqual({ email: 'client@example.com', password: 'temp-password' })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
})

it('refuses support operators, clients and protected accounts', async () => {
  owner.mockResolvedValueOnce(null)
  expect((await call()).status).toBe(403)
  denied.mockResolvedValueOnce('deployment_owner')
  const response = await call()
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'deployment_owner' })
  expect(reset).not.toHaveBeenCalled()
})
