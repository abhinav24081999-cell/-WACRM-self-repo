import { isUuid } from '@/lib/api/v1/pagination'
import { getPlatformOwner, isSharedPreview } from '@/lib/auth/platform-admin'
import { platformResetDenied, resetPassword } from '@/lib/auth/password-reset'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'

// A platform owner gives any user a temporary password. See docs/password-resets.md.
export async function POST(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const actor = await getPlatformOwner()
  if (!actor) return Response.json({ error: 'access_denied' }, { status: 403 })
  if (isSharedPreview()) return Response.json({ error: 'preview_read_only' }, { status: 403 })
  const limit = await checkRateLimit(`password-reset:${actor.id}`, RATE_LIMITS.passwordReset)
  if (!limit.success) return rateLimitResponse(limit)

  const { userId } = await params
  if (!isUuid(userId)) return Response.json({ error: 'not_found' }, { status: 404 })
  try {
    const denied = await platformResetDenied(actor.id, userId)
    if (denied) return Response.json({ error: denied }, { status: 403 })
    const { data: profile } = await supabaseAdmin().from('profiles').select('account_id, email')
      .eq('user_id', userId).maybeSingle<{ account_id: string | null; email: string | null }>()
    const password = await resetPassword(userId, { id: actor.id, kind: 'platform', accountId: profile?.account_id ?? null })
    if (!password) return Response.json({ error: 'not_found' }, { status: 404 })
    return Response.json({ email: profile?.email ?? null, password }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[platform-password-reset] failed:', (error as { code?: string }).code ?? 'unknown')
    return Response.json({ error: 'reset_failed' }, { status: 502 })
  }
}
