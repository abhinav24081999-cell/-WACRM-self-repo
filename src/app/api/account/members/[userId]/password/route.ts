import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isSharedPreview } from '@/lib/auth/platform-admin'
import { resetPassword, workspaceResetDenied } from '@/lib/auth/password-reset'
import { isUuid } from '@/lib/api/v1/pagination'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'

// The workspace owner gives a team member a temporary password. See docs/password-resets.md.
export async function POST(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const ctx = await requireRole('owner')
    if (isSharedPreview()) return NextResponse.json({ error: 'preview_read_only' }, { status: 403 })
    const limit = await checkRateLimit(`password-reset:${ctx.userId}`, RATE_LIMITS.passwordReset)
    if (!limit.success) return rateLimitResponse(limit)

    const { userId } = await params
    if (!isUuid(userId)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    const denied = await workspaceResetDenied(ctx.userId, ctx.accountId, userId)
    if (denied) return NextResponse.json({ error: denied }, { status: denied === 'not_found' ? 404 : 403 })
    const password = await resetPassword(userId, { id: ctx.userId, kind: 'workspace_owner', accountId: ctx.accountId })
    if (!password) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    return NextResponse.json({ password }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}
