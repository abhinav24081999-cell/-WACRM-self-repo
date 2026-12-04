import { beforeEach, expect, it, vi } from 'vitest'

const { role, denied, reset } = vi.hoisted(() => ({ role: vi.fn(), denied: vi.fn(), reset: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: role,
  toErrorResponse: () => new Response(null, { status: 403 }),
}))
vi.mock('@/lib/auth/password-reset', () => ({ workspaceResetDenied: denied, resetPassword: reset }))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

const owner = '00000000-0000-0000-0000-000000000001'
const account = '00000000-0000-0000-0000-0000000000aa'
const member = '00000000-0000-0000-0000-000000000002'
const call = (userId: string) => POST(new Request('https://crm.example', { method: 'POST' }), { params: Promise.resolve({ userId }) })

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  role.mockResolvedValue({ userId: owner, accountId: account })
  denied.mockResolvedValue(null)
  reset.mockResolvedValue('temp-password')
})

it('lets the workspace owner give a team member a temporary password, shown without caching', async () => {
  const response = await call(member)
  expect(role).toHaveBeenCalledWith('owner')
  expect(denied).toHaveBeenCalledWith(owner, account, member)
  expect(reset).toHaveBeenCalledWith(member, { id: owner, kind: 'workspace_owner', accountId: account })
  expect(await response.json()).toEqual({ password: 'temp-password' })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
})

it('refuses anyone who is not the owner, and members the owner may not reset', async () => {
  role.mockRejectedValueOnce(new Error('forbidden'))
  expect((await call(member)).status).toBe(403)
  denied.mockResolvedValueOnce('workspace_owner')
  const response = await call(member)
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: 'workspace_owner' })
  denied.mockResolvedValueOnce('not_found')
  expect((await call(member)).status).toBe(404)
  expect((await call('not-a-uuid')).status).toBe(404)
  expect(reset).not.toHaveBeenCalled()
})
