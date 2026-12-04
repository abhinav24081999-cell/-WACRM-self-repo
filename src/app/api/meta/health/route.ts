import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { readMetaIntegration } from '@/lib/meta/integration-store'

/** The workspace's last saved Meta health, for the in-app warning. Never returns a secret. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const health = (await readMetaIntegration(accountId))?.health
    return Response.json({
      status: health?.status ?? null,
      problems: health?.error ? health.error.split(',').filter(Boolean) : [],
      checkedAt: health?.checkedAt ?? null,
    }, { headers: { 'Cache-Control': 'private, max-age=300' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}
