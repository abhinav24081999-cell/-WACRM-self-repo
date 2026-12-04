import { beforeEach, expect, it, vi } from 'vitest'

const { getUser, updateUserById } = vi.hoisted(() => ({ getUser: vi.fn(), updateUserById: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser } }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ auth: { admin: { updateUserById } } }) }))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

const user = (flag?: boolean) => ({ data: { user: { id: 'user-1', app_metadata: flag ? { wacrm_password_reset_required: true } : {} } }, error: null })
const request = (body: object) => new Request('https://crm.example/api/auth/change-password', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

beforeEach(() => {
  __resetRateLimitForTests()
  vi.clearAllMocks()
  updateUserById.mockResolvedValue({ data: {}, error: null })
})

it('sets the chosen password and clears the reset flag', async () => {
  getUser.mockResolvedValue(user(true))
  const response = await POST(request({ password: 'a-new-password', confirm: 'a-new-password' }))
  expect(response.status).toBe(200)
  expect(updateUserById).toHaveBeenCalledWith('user-1', {
    password: 'a-new-password', app_metadata: { wacrm_password_reset_required: null },
  })
})

it('cannot be used to change a password at will', async () => {
  getUser.mockResolvedValue(user(false))
  const response = await POST(request({ password: 'a-new-password', confirm: 'a-new-password' }))
  expect(response.status).toBe(403)
  expect(updateUserById).not.toHaveBeenCalled()
  getUser.mockResolvedValue({ data: { user: null }, error: null })
  expect((await POST(request({}))).status).toBe(401)
})

it('rejects short, mismatched and weak passwords', async () => {
  getUser.mockResolvedValue(user(true))
  expect(await (await POST(request({ password: 'short', confirm: 'short' }))).json()).toEqual({ error: 'invalid_password' })
  expect(await (await POST(request({ password: 'a-new-password', confirm: 'other-password' }))).json()).toEqual({ error: 'mismatch' })
  updateUserById.mockResolvedValue({ data: null, error: { code: 'weak_password' } })
  const weak = await POST(request({ password: 'password1', confirm: 'password1' }))
  expect(weak.status).toBe(400)
  expect(await weak.json()).toEqual({ error: 'weak_password' })
})
