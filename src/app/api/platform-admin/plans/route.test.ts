import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ audits: [] as Record<string, unknown>[] }));

vi.mock('@/lib/auth/platform-admin', () => ({
  getPlatformOwner: async () => ({ id: 'owner-1' }),
  isSharedPreview: () => false,
}));
vi.mock('@/lib/i18n/translate', () => ({ getT: () => (key: string) => key }));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'platform_plan_audit') {
        return { insert: async (row: Record<string, unknown>) => { state.audits.push(row); return { error: null }; } };
      }
      const single = { maybeSingle: async () => ({ data: { id: planId, name: 'Pro' }, error: null }), single: async () => ({ data: { id: planId }, error: null }) };
      const filtered = { eq: () => ({ ...single, select: () => single, not: () => ({ select: () => single }) }) };
      return {
        insert: () => ({ select: () => single }),
        update: () => filtered,
        delete: () => filtered,
      };
    },
  }),
}));

import { POST } from './route';

const planId = '33333333-3333-4333-8333-333333333333';
const post = (body: unknown) => POST(new Request('http://x/api/platform-admin/plans', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(() => { state.audits = []; });

it('records who created a plan', async () => {
  const response = await post({
    id: null, action: 'save', name: 'Pro', features: ['ai'], monthly_price_paise: 100, yearly_price_paise: 1000,
    max_contacts: 10, max_team: 2, max_whatsapp: 1,
  });
  expect(response.status).toBe(201);
  expect(state.audits).toEqual([expect.objectContaining({ plan_id: planId, plan_name: 'Pro', actor_id: 'owner-1', action: 'created' })]);
});

it('records archiving with the plan name', async () => {
  expect((await post({ id: planId, action: 'archive' })).status).toBe(200);
  expect(state.audits).toEqual([expect.objectContaining({ action: 'archived', plan_name: 'Pro' })]);
});
