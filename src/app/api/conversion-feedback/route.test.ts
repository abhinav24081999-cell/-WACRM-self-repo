import { beforeEach, expect, it, vi } from 'vitest';

const { role, settings, admin } = vi.hoisted(() => ({
  role: vi.fn(),
  settings: vi.fn(),
  admin: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: role,
  toErrorResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@/lib/meta/integration', () => ({
  loadConversionSettings: settings,
  formConnectionFor: vi.fn(async () => null),
  formVerifyTokenFor: vi.fn(async () => 'token'),
}));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: admin }));

import { GET } from './route';

const accepted: Record<string, string> = { whatsapp: '2026-12-04T10:00:00Z' };
beforeEach(() => {
  vi.clearAllMocks();
  role.mockResolvedValue({ accountId: 'workspace' });
  settings.mockResolvedValue({
    google: false,
    live: true,
    meta: {
      WHATSAPP: { dataset: '1', token: 't', businessAccount: '2' },
      MESSENGER: {
        dataset: '3',
        token: 't',
        businessAccount: '4',
        testCode: 'T1',
      },
    },
  });
  admin.mockImplementation(() => {
    const filters: Record<string, unknown> = {};
    const query = {
      select: () => query,
      not: () => query,
      order: () => query,
      limit: () => query,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return query;
      },
      maybeSingle: async () => {
        expect(filters.account_id).toBe('workspace');
        const sentAt = accepted[filters.source as string];
        return { data: sentAt ? { sent_at: sentAt } : null, error: null };
      },
    };
    return { from: () => query };
  });
});

it("reports when Meta last accepted each channel's events, scoped to the workspace", async () => {
  const body = await (await GET()).json();
  expect(body).toMatchObject({
    sendEnabled: true,
    sources: expect.arrayContaining(['whatsapp', 'messenger']),
    metaTestSources: ['messenger'],
    lastAccepted: { whatsapp: '2026-12-04T10:00:00Z' },
  });
  expect(body.lastAccepted).not.toHaveProperty('messenger');
});

it('is admin only', async () => {
  role.mockRejectedValue(new Error('forbidden'));
  expect((await GET()).status).toBe(403);
});
