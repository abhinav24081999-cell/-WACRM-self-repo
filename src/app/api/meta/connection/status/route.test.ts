import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  integration: vi.fn(),
  form: vi.fn(),
  messenger: vi.fn(),
  inspect: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.role,
  toErrorResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@/lib/meta/integration-store', () => ({
  readMetaIntegration: mocks.integration,
}));
vi.mock('@/lib/meta/integration', () => ({ formConnectionFor: mocks.form }));
vi.mock('@/lib/social/meta', () => ({ socialConnectionFor: mocks.messenger }));
vi.mock('@/lib/meta/token-check', async (original) => ({
  ...(await original<typeof import('@/lib/meta/token-check')>()),
  inspectToken: mocks.inspect,
}));

import { GET } from './route';

const graph = vi.fn();
const check = (channel: string) =>
  GET(
    new Request(
      `https://example.com/api/meta/connection/status?channel=${channel}`
    )
  );

beforeEach(() => {
  mocks.role.mockResolvedValue({ accountId: 'workspace', userId: 'user' });
  mocks.integration.mockResolvedValue({ appId: '123' });
  mocks.form.mockResolvedValue({
    pageId: '42',
    accessToken: 'form-token',
    appSecret: 'secret',
  });
  mocks.messenger.mockResolvedValue({
    accountId: '42',
    accessToken: 'messenger-token',
    appSecret: 'secret',
  });
  mocks.inspect.mockResolvedValue({
    appId: '123',
    valid: true,
    expiresAt: null,
    scopes: ['pages_manage_metadata', 'leads_retrieval', 'pages_messaging'],
  });
  vi.stubGlobal('fetch', graph);
});

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['leads', 'leadgen', 'form-token'],
  ['messenger', 'messages', 'messenger-token'],
])(
  'verifies only the workspace app and channel field for %s',
  async (channel, field, token) => {
    graph.mockResolvedValueOnce(
      Response.json({ data: [{ id: '123', subscribed_fields: [field] }] })
    );
    const response = await check(channel);

    expect(await response.json()).toEqual({ status: 'connected' });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.role).toHaveBeenCalledWith('admin');
    expect(mocks.integration).toHaveBeenCalledWith('workspace');
    expect(mocks.inspect).toHaveBeenCalledWith('123', 'secret', token);
    expect(graph).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ headers: { Authorization: `Bearer ${token}` } })
    );
  }
);

it.each([
  ['leads', 'messages'],
  ['messenger', 'leadgen'],
])(
  'does not verify %s using a different app or channel field',
  async (channel, otherField) => {
    graph.mockResolvedValueOnce(
      Response.json({
        data: [
          { id: '456', subscribed_fields: ['leadgen', 'messages'] },
          { id: '123', subscribed_fields: [otherField] },
        ],
      })
    );
    expect(await (await check(channel)).json()).toEqual({
      status: 'verificationFailed',
      reason: 'missingSubscription',
    });
  }
);

it('reports invalid credentials and allows a subsequent check', async () => {
  mocks.inspect.mockRejectedValueOnce(new Error('Meta unavailable'));
  expect(await (await check('leads')).json()).toEqual({
    status: 'verificationFailed',
    reason: 'providerError',
  });
  expect(graph).not.toHaveBeenCalled();
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ id: '123', subscribed_fields: ['leadgen'] }] })
  );
  expect(await (await check('leads')).json()).toEqual({ status: 'connected' });
});

it('does not contact Meta when no credentials are configured or the caller is denied', async () => {
  mocks.form.mockResolvedValueOnce(null);
  expect(await (await check('leads')).json()).toEqual({
    status: 'notConfigured',
  });
  mocks.role.mockRejectedValueOnce(new Error('Denied'));
  expect((await check('messenger')).status).toBe(403);
  expect(graph).not.toHaveBeenCalled();
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it('distinguishes missing permissions from expired credentials', async () => {
  mocks.inspect.mockResolvedValueOnce({
    appId: '123',
    valid: true,
    scopes: [],
  });
  mocks.inspect.mockResolvedValueOnce({
    appId: '123',
    valid: false,
    scopes: [],
  });

  expect(await (await check('leads')).json()).toMatchObject({
    reason: 'missingPermissions',
  });
  expect(await (await check('leads')).json()).toMatchObject({
    reason: 'invalidToken',
  });
  expect(graph).not.toHaveBeenCalled();
});
