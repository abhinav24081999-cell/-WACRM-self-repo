import { randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { RESET_REQUIRED } from './reset-flag'

// Admins reset passwords; people do not reset their own. See docs/password-resets.md.

export { mustChangePassword, RESET_REQUIRED } from './reset-flag'

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 72

export type ResetDenied = 'self' | 'not_found' | 'deployment_owner' | 'platform_owner' | 'platform_operator' | 'workspace_owner'

/** A readable temporary password with every character class Supabase may require. */
export function temporaryPassword() {
  return `${randomBytes(12).toString('base64url')}aA1!`
}

export function validNewPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= MIN_PASSWORD_LENGTH && value.length <= MAX_PASSWORD_LENGTH
}

function deploymentOwnerId() {
  return process.env.WACRM_PLATFORM_ADMIN_USER_ID?.trim() || undefined
}

async function platformRole(userId: string) {
  if (userId === deploymentOwnerId()) return 'deployment_owner' as const
  const { data, error } = await supabaseAdmin().from('platform_admins').select('role')
    .eq('user_id', userId).maybeSingle<{ role: 'owner' | 'support' }>()
  if (error) throw error
  return data?.role ?? null
}

/** Whether a platform owner may reset this user's password. */
export async function platformResetDenied(actorId: string, targetId: string): Promise<ResetDenied | null> {
  if (actorId === targetId) return 'self'
  const role = await platformRole(targetId)
  if (role === 'deployment_owner') return 'deployment_owner'
  // Only the deployment owner resets another platform owner, so one owner operator cannot take over another.
  if (role === 'owner' && actorId !== deploymentOwnerId()) return 'platform_owner'
  return null
}

/** Whether a workspace owner may reset this user's password: a non-owner member of the same workspace. */
export async function workspaceResetDenied(actorId: string, accountId: string, targetId: string): Promise<ResetDenied | null> {
  if (actorId === targetId) return 'self'
  const { data, error } = await supabaseAdmin().from('profiles').select('account_role')
    .eq('user_id', targetId).eq('account_id', accountId).maybeSingle<{ account_role: string }>()
  if (error) throw error
  if (!data) return 'not_found'
  if (data.account_role === 'owner') return 'workspace_owner'
  if (await platformRole(targetId)) return 'platform_operator'
  return null
}

/**
 * Gives the user a new temporary password, makes them choose their own at the next sign-in, signs
 * them out everywhere and records the reset. Returns the temporary password, or null for an unknown user.
 */
export async function resetPassword(targetId: string, actor: { id: string; kind: 'platform' | 'workspace_owner'; accountId: string | null }) {
  const db = supabaseAdmin()
  const password = temporaryPassword()
  const { error } = await db.auth.admin.updateUserById(targetId, {
    password, app_metadata: { [RESET_REQUIRED]: true },
  })
  if (error) {
    if (error.status === 404 || error.code === 'user_not_found') return null
    throw error
  }
  const { error: revokeError } = await db.rpc('revoke_user_sessions', { p_user_id: targetId })
  if (revokeError) throw revokeError
  const { error: logError } = await db.from('password_reset_log').insert({
    target_user_id: targetId, actor_user_id: actor.id, account_id: actor.accountId, actor_kind: actor.kind,
  })
  if (logError) throw logError
  return password
}
