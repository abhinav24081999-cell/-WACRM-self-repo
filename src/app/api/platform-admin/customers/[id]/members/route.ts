import { isUuid } from '@/lib/api/v1/pagination'
import { getPlatformOperator } from '@/lib/auth/platform-admin'
import { supabaseAdmin } from '@/lib/flows/admin-client'

// The users of one client workspace, for the platform admin's Users list. No secrets.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const operator = await getPlatformOperator()
  if (!operator) return Response.json({ error: 'access_denied' }, { status: 403 })
  const { id } = await params
  if (!isUuid(id)) return Response.json({ error: 'not_found' }, { status: 404 })
  const { data, error } = await supabaseAdmin().from('profiles')
    .select('user_id, full_name, email, account_role, created_at').eq('account_id', id)
    .order('created_at', { ascending: true }).limit(500)
    .returns<{ user_id: string; full_name: string | null; email: string | null; account_role: string; created_at: string }[]>()
  if (error) return Response.json({ error: 'load_failed' }, { status: 503 })
  return Response.json({
    canReset: operator.role === 'owner',
    members: (data ?? []).map(row => ({
      userId: row.user_id, name: row.full_name || null, email: row.email, role: row.account_role,
      self: row.user_id === operator.user.id,
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
