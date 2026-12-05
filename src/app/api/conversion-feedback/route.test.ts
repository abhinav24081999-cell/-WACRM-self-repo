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

import { GET, POST } from './route';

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
        const sentAt =
          filters.state === 'accepted'
            ? accepted[filters.source as string]
            : filters.source === 'messenger'
              ? '2026-12-04T11:00:00Z'
              : undefined;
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
    lastTested: { messenger: '2026-12-04T11:00:00Z' },
  });
  expect(body.lastAccepted).not.toHaveProperty('messenger');
});

it('is admin only', async () => {
  role.mockRejectedValue(new Error('forbidden'));
  expect((await GET()).status).toBe(403);
});

it('restores only configured Meta defaults for the active workspace, even when sending is paused', async () => {
  const configured = await settings();
  settings.mockResolvedValueOnce({ ...configured, live: false });
  const upsert = vi.fn().mockResolvedValue({ error: null });
  admin.mockReturnValueOnce({ from: vi.fn().mockReturnValue({ upsert }) });
  const response = await POST(
    new Request('https://example.com/api/conversion-feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'restore_meta_defaults' }),
    })
  );
  expect(response.status).toBe(204);
  expect(role).toHaveBeenCalledWith('admin', 'capi');
  expect(upsert).toHaveBeenCalledWith(
    ['whatsapp', 'messenger'].flatMap((source) => [
      {
        account_id: 'workspace',
        source,
        stage: 'qualified',
        destination: 'QualifiedLead',
        delivery: 'automatic',
        test_mode: false,
      },
      {
        account_id: 'workspace',
        source,
        stage: 'converted',
        destination: 'Purchase',
        delivery: 'automatic',
        test_mode: false,
      },
    ]),
    { onConflict: 'account_id,source,stage' }
  );
});
