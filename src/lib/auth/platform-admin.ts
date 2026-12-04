import type { User } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { createClient } from '@/lib/supabase/server';

export type PlatformRole = 'owner' | 'support';
export type PlatformOperator = { user: User; role: PlatformRole };

/**
 * The signed-in platform operator. The user named in WACRM_PLATFORM_ADMIN_USER_ID is always an
 * owner; others are listed in platform_admins as owner (full control) or support (view only).
 */
export async function getPlatformOperator(): Promise<PlatformOperator | null> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;

  const deploymentOwner = process.env.WACRM_PLATFORM_ADMIN_USER_ID?.trim();
  if (deploymentOwner && user.id === deploymentOwner) return { user, role: 'owner' };

  try {
    const { data } = await supabaseAdmin()
      .from('platform_admins')
      .select('role')
      .eq('user_id', user.id)
      .maybeSingle<{ role: PlatformRole }>();
    return data?.role === 'owner' || data?.role === 'support'
      ? { user, role: data.role }
      : null;
  } catch {
    return null;
  }
}

/** Any platform operator: enough to view clients. */
export async function getPlatformAdmin() {
  return (await getPlatformOperator())?.user ?? null;
}

/** A platform owner: needed to create clients or change plans, payments, access and operators. */
export async function getPlatformOwner() {
  const operator = await getPlatformOperator();
  return operator?.role === 'owner' ? operator.user : null;
}

export function isSharedPreview() {
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV === 'production')
    return false;
  const ref = process.env.WACRM_ISOLATED_PREVIEW_PROJECT_REF;
  const live = process.env.WACRM_LIVE_SUPABASE_PROJECT_REF;
  return (
    !ref ||
    !live ||
    ref === live ||
    !/^[a-z0-9]{20}$/.test(ref) ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !==
      `https://${ref}.supabase.co`
  );
}
