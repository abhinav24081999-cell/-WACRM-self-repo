import { supabaseAdmin } from '@/lib/flows/admin-client';
import type { PlanFeature } from '@/lib/auth/workspace-plan';

// What the client sees of their own subscription: plan, limits, usage and the end date.
// Prices, payments and the audit trail stay in the platform admin panel.

export type WorkspacePlanSummary = {
  state: 'active' | 'trial' | 'expired' | 'suspended' | 'scheduled';
  accessType: 'free' | 'trial' | 'paid' | 'lifetime' | null;
  billingCycle: 'monthly' | 'yearly' | null;
  startsOn: string | null;
  endsOn: string | null;
  /** Whole days until ends_on, in the platform's billing time zone; null with no end date. */
  daysLeft: number | null;
  plan: { name: string; features: PlanFeature[] } | null;
  limits: { contacts: number | null; team: number | null; whatsapp: number | null };
  usage: { contacts: number; team: number; whatsapp: number };
};

type Subscription = {
  access_type: WorkspacePlanSummary['accessType'];
  billing_cycle: WorkspacePlanSummary['billingCycle'];
  starts_on: string;
  ends_on: string | null;
  suspended: boolean;
};
type Settings = {
  max_contacts: number | null;
  max_team: number | null;
  max_whatsapp: number | null;
  features: PlanFeature[] | null;
  platform_plans: { name: string; max_contacts: number | null; max_team: number | null; max_whatsapp: number | null; features: PlanFeature[] } | null;
};

/** Today in Asia/Kolkata, matching private.commercial_today(). */
export function commercialToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

const dayMs = 24 * 60 * 60 * 1000;

export function accessState(subscription: Subscription | null, today: string): WorkspacePlanSummary['state'] {
  if (!subscription) return 'active';
  if (subscription.suspended) return 'suspended';
  if (subscription.starts_on > today) return 'scheduled';
  if (subscription.ends_on && subscription.ends_on < today) return 'expired';
  return subscription.access_type === 'trial' ? 'trial' : 'active';
}

export async function getWorkspacePlanSummary(accountId: string, now = new Date()): Promise<WorkspacePlanSummary> {
  const db = supabaseAdmin();
  const count = async (table: string, roles?: string[]) => {
    let query = db.from(table).select('account_id', { count: 'exact', head: true }).eq('account_id', accountId);
    if (roles) query = query.in('account_role', roles);
    const { count: total, error } = await query;
    if (error) throw error;
    return total ?? 0;
  };
  const [subscription, settings, contacts, team, whatsapp] = await Promise.all([
    db.from('workspace_subscriptions').select('access_type, billing_cycle, starts_on, ends_on, suspended')
      .eq('account_id', accountId).maybeSingle<Subscription>(),
    db.from('workspace_plan_settings')
      .select('max_contacts, max_team, max_whatsapp, features, platform_plans(name, max_contacts, max_team, max_whatsapp, features)')
      .eq('account_id', accountId).maybeSingle<Settings>(),
    count('contacts'),
    count('profiles', ['admin', 'agent']),
    count('whatsapp_config'),
  ]);
  if (subscription.error) throw subscription.error;
  if (settings.error) throw settings.error;

  const sub = subscription.data;
  const row = settings.data;
  const plan = row?.platform_plans ?? null;
  const today = commercialToday(now);
  return {
    state: accessState(sub, today),
    accessType: sub?.access_type ?? null,
    billingCycle: sub?.billing_cycle ?? null,
    startsOn: sub?.starts_on ?? null,
    endsOn: sub?.ends_on ?? null,
    daysLeft: sub?.ends_on ? Math.round((Date.parse(sub.ends_on) - Date.parse(today)) / dayMs) : null,
    plan: plan ? { name: plan.name, features: row?.features ?? plan.features } : null,
    limits: {
      contacts: row?.max_contacts ?? plan?.max_contacts ?? null,
      team: row?.max_team ?? plan?.max_team ?? null,
      whatsapp: row?.max_whatsapp ?? plan?.max_whatsapp ?? null,
    },
    usage: { contacts, team, whatsapp },
  };
}
