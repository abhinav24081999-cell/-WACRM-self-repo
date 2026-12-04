import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { db, operatorRole, profile, updateUserById, rpc, insert } = vi.hoisted(() => ({
  db: {} as Record<string, unknown>,
  operatorRole: { value: null as 'owner' | 'support' | null },
  profile: { value: null as { account_role: string } | null },
  updateUserById: vi.fn(),
  rpc: vi.fn(),
  insert: vi.fn(),
}))

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => db }))

import { platformResetDenied, resetPassword, temporaryPassword, validNewPassword, workspaceResetDenied } from './password-reset'

const deploymentOwner = '00000000-0000-0000-0000-00000000000a'
const operator = '00000000-0000-0000-0000-00000000000b'
const member = '00000000-0000-0000-0000-00000000000c'
const account = '00000000-0000-0000-0000-0000000000aa'

function query(result: () => unknown) {
  const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => ({ data: result(), error: null }) }
  return builder
}

beforeEach(() => {
  vi.stubEnv('WACRM_PLATFORM_ADMIN_USER_ID', deploymentOwner)
  operatorRole.value = null
  profile.value = { account_role: 'agent' }
  Object.assign(db, {
    from: (table: string) => table === 'platform_admins'
      ? query(() => operatorRole.value ? { role: operatorRole.value } : null)
      : table === 'profiles' ? query(() => profile.value) : { insert },
    rpc,
    auth: { admin: { updateUserById } },
  })
  updateUserById.mockResolvedValue({ data: {}, error: null })
  rpc.mockResolvedValue({ data: 2, error: null })
  insert.mockResolvedValue({ error: null })
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('lets a platform owner reset anyone but themselves and the deployment owner', async () => {
  expect(await platformResetDenied(operator, member)).toBeNull()
  expect(await platformResetDenied(operator, operator)).toBe('self')
  expect(await platformResetDenied(operator, deploymentOwner)).toBe('deployment_owner')
  operatorRole.value = 'support'
  expect(await platformResetDenied(operator, member)).toBeNull()
})

it('lets only the deployment owner reset another platform owner', async () => {
  operatorRole.value = 'owner'
  expect(await platformResetDenied(operator, member)).toBe('platform_owner')
  expect(await platformResetDenied(deploymentOwner, member)).toBeNull()
})

it('lets a workspace owner reset only non-owner members of their own workspace', async () => {
  const owner = '00000000-0000-0000-0000-00000000000d'
  expect(await workspaceResetDenied(owner, account, member)).toBeNull()
  expect(await workspaceResetDenied(owner, account, owner)).toBe('self')
  profile.value = null
  expect(await workspaceResetDenied(owner, account, member)).toBe('not_found')
  profile.value = { account_role: 'owner' }
  expect(await workspaceResetDenied(owner, account, member)).toBe('workspace_owner')
  profile.value = { account_role: 'admin' }
  operatorRole.value = 'support'
  expect(await workspaceResetDenied(owner, account, member)).toBe('platform_operator')
  expect(await workspaceResetDenied(owner, account, deploymentOwner)).toBe('platform_operator')
})

it('sets a temporary password, requires a new one, signs the user out and logs the reset', async () => {
  const password = await resetPassword(member, { id: operator, kind: 'platform', accountId: account })
  expect(password).toMatch(/^[\w-]{16}aA1!$/)
  expect(updateUserById).toHaveBeenCalledWith(member, { password, app_metadata: { wacrm_password_reset_required: true } })
  expect(rpc).toHaveBeenCalledWith('revoke_user_sessions', { p_user_id: member })
  expect(insert).toHaveBeenCalledWith({ target_user_id: member, actor_user_id: operator, account_id: account, actor_kind: 'platform' })
  expect(JSON.stringify(insert.mock.calls)).not.toContain(password)
})

it('reports an unknown user and stops before signing anyone out', async () => {
  updateUserById.mockResolvedValue({ data: null, error: { status: 404, code: 'user_not_found' } })
  expect(await resetPassword(member, { id: operator, kind: 'platform', accountId: null })).toBeNull()
  expect(rpc).not.toHaveBeenCalled()
  expect(insert).not.toHaveBeenCalled()
})

it('makes different temporary passwords and checks new password length', () => {
  expect(temporaryPassword()).not.toBe(temporaryPassword())
  expect(validNewPassword('1234567')).toBe(false)
  expect(validNewPassword('12345678')).toBe(true)
  expect(validNewPassword('x'.repeat(73))).toBe(false)
  expect(validNewPassword(12345678)).toBe(false)
})
