import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  operator: null as null | { user: { id: string }; role: 'owner' | 'support' },
  profile: null as null | { user_id: string },
  upserts: [] as unknown[],
  deletes: [] as unknown[],
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  getPlatformOperator: async () => state.operator,
  isSharedPreview: () => false,
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'profiles') {
        return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: state.profile, error: null }) }) }) }) };
      }
      return {
        upsert: async (value: unknown) => { state.upserts.push(value); return { error: null }; },
        delete: () => ({ eq: async (_: string, id: string) => { state.deletes.push(id); return { error: null }; } }),
      };
    },
  }),
}));

import { DELETE, POST } from './route';

const owner = { user: { id: '11111111-1111-4111-8111-111111111111' }, role: 'owner' as const };
const other = '22222222-2222-4222-8222-222222222222';
const post = (body: unknown) => POST(new Request('http://x/api/platform-admin/operators', { method: 'POST', body: JSON.stringify(body) }));
const remove = (id: string) => DELETE(new Request(`http://x/api/platform-admin/operators?userId=${id}`, { method: 'DELETE' }));

beforeEach(() => {
  state.operator = owner;
  state.profile = { user_id: other };
  state.upserts = [];
  state.deletes = [];
});

describe('platform operators', () => {
  it('lets an owner add someone with a WACRM login', async () => {
    const response = await post({ email: ' Help@Example.com ', role: 'support' });
    expect(response.status).toBe(200);
    expect(state.upserts).toEqual([{ user_id: other, role: 'support', created_by: owner.user.id }]);
  });

  it('refuses support operators and unknown people', async () => {
    state.operator = { ...owner, role: 'support' };
    expect((await post({ email: 'a@b.co', role: 'support' })).status).toBe(403);
    expect((await remove(other)).status).toBe(403);
    state.operator = null;
    expect((await post({ email: 'a@b.co', role: 'support' })).status).toBe(403);
    expect(state.upserts).toEqual([]);
  });

  it('needs an existing login and a valid role', async () => {
    expect((await post({ email: 'a@b.co', role: 'admin' })).status).toBe(400);
    state.profile = null;
    const response = await post({ email: 'a@b.co', role: 'owner' });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'user_not_found' });
  });

  it('removes others but never yourself', async () => {
    expect((await remove(owner.user.id)).status).toBe(409);
    expect((await remove(other)).status).toBe(204);
    expect(state.deletes).toEqual([other]);
  });
});
