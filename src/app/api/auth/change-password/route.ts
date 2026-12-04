import { mustChangePassword, RESET_REQUIRED, validNewPassword } from '@/lib/auth/password-reset'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import { createClient } from '@/lib/supabase/server'

// After an admin reset (or a new account), the person chooses their own password here. It only
// works while the reset flag is set, so it is not a way to change a password at will.
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return Response.json({ error: 'unauthorized' }, { status: 401 })
  if (!mustChangePassword(user)) return Response.json({ error: 'not_required' }, { status: 403 })
  const limit = await checkRateLimit(`password-change:${user.id}`, RATE_LIMITS.passwordReset)
  if (!limit.success) return rateLimitResponse(limit)

  const body = await request.json().catch(() => null) as { password?: unknown; confirm?: unknown } | null
  if (!validNewPassword(body?.password)) return Response.json({ error: 'invalid_password' }, { status: 400 })
  if (body.password !== body.confirm) return Response.json({ error: 'mismatch' }, { status: 400 })

  const { error: updateError } = await supabaseAdmin().auth.admin.updateUserById(user.id, {
    password: body.password, app_metadata: { [RESET_REQUIRED]: null },
  })
  if (updateError) {
    // Supabase rejects passwords that are too weak or were leaked; the person picks another.
    if (updateError.code === 'weak_password' || updateError.code === 'same_password') {
      return Response.json({ error: updateError.code }, { status: 400 })
    }
    console.error('[change-password] update failed:', updateError.code ?? 'unknown')
    return Response.json({ error: 'update_failed' }, { status: 502 })
  }
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
