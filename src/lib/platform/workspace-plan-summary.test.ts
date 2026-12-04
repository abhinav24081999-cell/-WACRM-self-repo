import { describe, expect, it, vi } from 'vitest';

const rows = vi.hoisted(() => ({
  subscription: null as unknown,
  settings: null as unknown,
  counts: { contacts: 40, profiles: 2, whatsapp_config: 1 } as Record<string, number>,
}));

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.maybeSingle = async () => ({ data: table === 'workspace_subscriptions' ? rows.subscription : rows.settings, error: null });
      chain.then = (resolve: (value: unknown) => void) => resolve({ count: rows.counts[table], error: null });
      return chain;
    },
  }),
}));

import { accessState, commercialToday, getWorkspacePlanSummary } from './workspace-plan-summary';

const sub = { access_type: 'trial', billing_cycle: null, starts_on: '2026-11-20', ends_on: '2026-12-08', suspended: false } as const;

describe('workspace plan summary', () => {
  it('uses the India billing date', () => {
    expect(commercialToday(new Date('2026-12-03T20:00:00Z'))).toBe('2026-12-04');
  });

  it('matches the database access states', () => {
    expect(accessState(null, '2026-12-04')).toBe('active');
    expect(accessState(sub, '2026-12-04')).toBe('trial');
    expect(accessState(sub, '2026-12-09')).toBe('expired');
    expect(accessState({ ...sub, suspended: true }, '2026-12-04')).toBe('suspended');
    expect(accessState({ ...sub, starts_on: '2026-12-05' }, '2026-12-04')).toBe('scheduled');
  });

  it('combines plan limits, overrides, usage and days left', async () => {
    rows.subscription = sub;
    rows.settings = {
      max_contacts: 50, max_team: null, max_whatsapp: null, features: null,
      platform_plans: { name: 'Starter', max_contacts: 100, max_team: 3, max_whatsapp: 1, features: ['ai'] },
    };
    const summary = await getWorkspacePlanSummary('acc', new Date('2026-12-04T06:00:00Z'));
    expect(summary).toMatchObject({
      state: 'trial', endsOn: '2026-12-08', daysLeft: 4,
      plan: { name: 'Starter', features: ['ai'] },
      limits: { contacts: 50, team: 3, whatsapp: 1 },
      usage: { contacts: 40, team: 2, whatsapp: 1 },
    });
  });
});
