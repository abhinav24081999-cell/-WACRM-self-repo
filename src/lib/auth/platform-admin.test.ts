import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformAdmin, getPlatformOperator, getPlatformOwner, isSharedPreview } from './platform-admin';

const store = vi.hoisted(() => ({ row: null as { role: string } | null }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: store.row }) }) }) }),
  }),
}));
afterEach(() => vi.unstubAllEnvs());

it('only enables preview writes for the configured isolated project', () => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('WACRM_LIVE_SUPABASE_PROJECT_REF', 'aaaaaaaaaaaaaaaaaaaa');
  vi.stubEnv('WACRM_ISOLATED_PREVIEW_PROJECT_REF', 'bbbbbbbbbbbbbbbbbbbb');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co');
  expect(isSharedPreview()).toBe(true);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co');
  expect(isSharedPreview()).toBe(false);
  vi.stubEnv('WACRM_LIVE_SUPABASE_PROJECT_REF', 'bbbbbbbbbbbbbbbbbbbb');
  expect(isSharedPreview()).toBe(true);
});

describe('platform operator roles', () => {
  const user = { id: 'user-1' };

  beforeEach(async () => {
    store.row = null;
    const { createClient } = await import('@/lib/supabase/server');
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user }, error: null }) },
    } as never);
  });

  it('treats the deployment owner as an owner without a table row', async () => {
    vi.stubEnv('WACRM_PLATFORM_ADMIN_USER_ID', 'user-1');
    expect((await getPlatformOperator())?.role).toBe('owner');
    expect(await getPlatformOwner()).toEqual(user);
  });

  it('lets support view but not change', async () => {
    vi.stubEnv('WACRM_PLATFORM_ADMIN_USER_ID', 'someone-else');
    store.row = { role: 'support' };
    expect(await getPlatformAdmin()).toEqual(user);
    expect(await getPlatformOwner()).toBeNull();
  });

  it('rejects people who are not listed', async () => {
    vi.stubEnv('WACRM_PLATFORM_ADMIN_USER_ID', 'someone-else');
    expect(await getPlatformOperator()).toBeNull();
    store.row = { role: 'viewer' };
    expect(await getPlatformAdmin()).toBeNull();
  });
});
