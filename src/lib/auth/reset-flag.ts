import type { User } from '@supabase/supabase-js'

// Kept free of server-only imports so the middleware can use it.

/** Set in app_metadata (service role only) until the person chooses their own password. */
export const RESET_REQUIRED = 'wacrm_password_reset_required'

/** Paths a person who must choose a new password can still reach. */
export const CHANGE_PASSWORD_PATHS = ['/change-password', '/api/auth/change-password']

export function mustChangePassword(user: Pick<User, 'app_metadata'> | null | undefined) {
  return user?.app_metadata?.[RESET_REQUIRED] === true
}
