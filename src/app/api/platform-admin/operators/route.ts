import { getPlatformOperator, isSharedPreview } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit';

// Platform operators: any operator can see the list, only owners add or remove people.
// The deployment owner (WACRM_PLATFORM_ADMIN_USER_ID) is always an owner and is not stored here.

const roles = ['owner', 'support'] as const;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

async function ownerOrError() {
  const operator = await getPlatformOperator();
  if (!operator) return { error: Response.json({ error: 'access_denied' }, { status: 403 }) };
  if (isSharedPreview()) return { error: Response.json({ error: 'preview_read_only' }, { status: 403 }) };
  if (operator.role !== 'owner') return { error: Response.json({ error: 'owner_only' }, { status: 403 }) };
  const limit = await checkRateLimit(`platform-operators:${operator.user.id}`, RATE_LIMITS.adminAction);
  if (!limit.success) return { error: rateLimitResponse(limit) };
  return { operator };
}

export async function GET() {
  const operator = await getPlatformOperator();
  if (!operator) return Response.json({ error: 'access_denied' }, { status: 403 });
  const db = supabaseAdmin();
  const { data, error } = await db.from('platform_admins').select('user_id, role, created_at')
    .order('created_at', { ascending: true }).returns<{ user_id: string; role: string; created_at: string }[]>();
  if (error) return Response.json({ error: 'load_failed' }, { status: 503 });
  const ids = (data ?? []).map(row => row.user_id);
  const { data: people } = ids.length
    ? await db.from('profiles').select('user_id, email, full_name').in('user_id', ids)
      .returns<{ user_id: string; email: string; full_name: string | null }[]>()
    : { data: [] };
  const byId = new Map((people ?? []).map(person => [person.user_id, person]));
  return Response.json({
    role: operator.role,
    me: operator.user.id,
    deploymentOwner: operator.user.id === process.env.WACRM_PLATFORM_ADMIN_USER_ID?.trim(),
    operators: (data ?? []).map(row => ({
      userId: row.user_id,
      role: row.role,
      email: byId.get(row.user_id)?.email ?? null,
      name: byId.get(row.user_id)?.full_name || null,
      createdAt: row.created_at,
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const { operator, error } = await ownerOrError();
  if (error) return error;
  const body = await request.json().catch(() => null) as { email?: unknown; role?: unknown } | null;
  const address = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = roles.find(value => value === body?.role);
  if (!role || address.length > 254 || !email.test(address)) {
    return Response.json({ error: 'invalid_input' }, { status: 400 });
  }
  const db = supabaseAdmin();
  // Operators sign in like everyone else, so they need a WACRM login first.
  const { data: person, error: lookupError } = await db.from('profiles').select('user_id')
    .eq('email', address).limit(1).maybeSingle<{ user_id: string }>();
  if (lookupError) return Response.json({ error: 'load_failed' }, { status: 503 });
  if (!person) return Response.json({ error: 'user_not_found' }, { status: 404 });
  if (person.user_id === process.env.WACRM_PLATFORM_ADMIN_USER_ID?.trim()) {
    return Response.json({ error: 'deployment_owner' }, { status: 409 });
  }
  const { error: saveError } = await db.from('platform_admins')
    .upsert({ user_id: person.user_id, role, created_by: operator.user.id }, { onConflict: 'user_id' })
  if (saveError) return Response.json({ error: 'save_failed' }, { status: 503 });
  return Response.json({ userId: person.user_id, role })
}

export async function DELETE(request: Request) {
  const { operator, error } = await ownerOrError();
  if (error) return error;
  const userId = new URL(request.url).searchParams.get('userId') ?? '';
  if (!uuid.test(userId)) return Response.json({ error: 'invalid_input' }, { status: 400 });
  if (userId === operator.user.id) return Response.json({ error: 'cannot_remove_self' }, { status: 409 });
  const { error: removeError } = await supabaseAdmin().from('platform_admins').delete().eq('user_id', userId);
  if (removeError) return Response.json({ error: 'save_failed' }, { status: 503 });
  return new Response(null, { status: 204 });
}
