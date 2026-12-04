import { supabaseAdmin } from '@/lib/flows/admin-client';
import { type Plan, type WorkspacePlan } from '@/lib/auth/workspace-plan';

export async function getPlans(preview: boolean): Promise<Plan[] | null> {
  if (preview) return null;
  const { data, error } = await supabaseAdmin()
    .from('platform_plans')
    .select(
      'id,name,monthly_price_paise,yearly_price_paise,max_contacts,max_team,max_whatsapp,features,archived_at'
    )
    .order('archived_at', { nullsFirst: true })
    .order('name');
  if (error) return null;
  return data as Plan[];
}

export async function getWorkspacePlans(
  ids: string[],
  preview: boolean
): Promise<WorkspacePlan[] | null> {
  if (!ids.length) return [];
  if (preview) return null;
  const { data, error } = await supabaseAdmin()
    .from('workspace_plan_settings')
    .select('account_id,plan_id,max_contacts,max_team,max_whatsapp,features')
    .in('account_id', ids);
  return error ? null : (data as WorkspacePlan[]);
}

export type PlanChange = {
  id: string;
  plan_name: string;
  action: 'created' | 'updated' | 'archived' | 'restored' | 'deleted';
  created_at: string;
  actor: string | null;
};

/** The latest plan catalog edits, newest first, with who made them. */
export async function getPlanHistory(preview: boolean): Promise<PlanChange[] | null> {
  if (preview) return null;
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('platform_plan_audit')
    .select('id,plan_name,action,created_at,actor_id')
    .order('created_at', { ascending: false })
    .limit(20)
    .returns<(Omit<PlanChange, 'actor'> & { actor_id: string })[]>();
  if (error) return null;
  const ids = [...new Set((data ?? []).map((row) => row.actor_id))];
  const { data: people } = ids.length
    ? await db
        .from('profiles')
        .select('user_id,email,full_name')
        .in('user_id', ids)
        .returns<{ user_id: string; email: string | null; full_name: string | null }[]>()
    : { data: [] };
  const names = new Map((people ?? []).map((p) => [p.user_id, p.full_name || p.email]));
  return (data ?? []).map(({ actor_id, ...row }) => ({ ...row, actor: names.get(actor_id) ?? null }));
}
