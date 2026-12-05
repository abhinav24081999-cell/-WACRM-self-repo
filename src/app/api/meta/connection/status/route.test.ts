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
  graph.mockReset();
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
    type: 'page',
    pageId: '42',
    expiresAt: null,
    scopes: [
      'pages_show_list',
      'pages_manage_metadata',
      'leads_retrieval',
      'pages_messaging',
    ],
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
    diagnostic: { step: 'token' },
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

it('identifies the missing scope Meta requires to read Page subscriptions', async () => {
  mocks.inspect.mockResolvedValueOnce({
    appId: '123',
    pageId: '42',
    type: 'page',
    valid: true,
    scopes: ['pages_manage_metadata', 'leads_retrieval'],
  });
  expect(await (await check('leads')).json()).toMatchObject({
    reason: 'missingPermissions',
    diagnostic: { step: 'token', permissions: ['pages_show_list'] },
  });
  expect(graph).not.toHaveBeenCalled();
});

it('rejects a token issued for another Page', async () => {
  mocks.inspect.mockResolvedValueOnce({
    appId: '123',
    pageId: '43',
    type: 'page',
    valid: true,
    scopes: ['pages_show_list', 'pages_manage_metadata', 'leads_retrieval'],
  });
  expect(await (await check('leads')).json()).toMatchObject({
    reason: 'wrongPage',
  });
  expect(graph).not.toHaveBeenCalled();
});

it('reports a safe Meta permissions diagnostic without the provider message', async () => {
  graph.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          code: 200,
          error_subcode: 12,
          message: 'token=do-not-print',
          fbtrace_id: 'test-trace',
        },
      },
      { status: 403 }
    )
  );
  const body = await (await check('leads')).json();
  expect(body).toMatchObject({
    reason: 'pageAccessDenied',
    diagnostic: {
      step: 'subscriptions',
      code: 200,
      subcode: 12,
      traceId: 'test-trace',
      httpStatus: 403,
    },
  });
  expect(JSON.stringify(body)).not.toContain('do-not-print');
});

it('does not interpret an unreadable subscriptions payload as a missing subscription', async () => {
  graph.mockResolvedValueOnce(Response.json({ data: { id: '123' } }));
  expect(await (await check('leads')).json()).toMatchObject({
    reason: 'invalidProviderResponse',
    diagnostic: { step: 'subscriptions' },
  });
});

it('uses a fresh subscription timeout after token validation', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  mocks.inspect.mockImplementationOnce(async () => {
    expect(timeout).not.toHaveBeenCalled();
    return {
      appId: '123',
      pageId: '42',
      type: 'page',
      valid: true,
      scopes: ['pages_show_list', 'pages_manage_metadata', 'leads_retrieval'],
    };
  });
  graph.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));
  try {
    expect(await (await check('leads')).json()).toMatchObject({
      reason: 'providerTimeout',
      diagnostic: { step: 'subscriptions' },
    });
  } finally {
    timeout.mockRestore();
  }
});

it('proves Page identity through the Page token when token metadata omits it', async () => {
  mocks.inspect.mockResolvedValueOnce({
    appId: '123',
    type: 'page',
    valid: true,
    scopes: ['pages_show_list', 'pages_manage_metadata', 'leads_retrieval'],
  });
  graph.mockResolvedValueOnce(Response.json({ id: '42' }));
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ id: '123', subscribed_fields: ['leadgen'] }] })
  );
  expect(await (await check('leads')).json()).toEqual({ status: 'connected' });
  expect(String(graph.mock.calls[0][0])).toContain('/me?fields=id');
});

it('keeps the Graph host fixed while following Page subscription pagination', async () => {
  graph.mockResolvedValueOnce(
    Response.json({
      data: [{ id: '456', subscribed_fields: ['leadgen'] }],
      paging: {
        next: 'https://example.test/?token=ignore',
        cursors: { after: 'later' },
      },
    })
  );
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ id: '123', subscribed_fields: ['leadgen'] }] })
  );
  expect(await (await check('leads')).json()).toEqual({ status: 'connected' });
  expect(graph).toHaveBeenCalledTimes(2);
  expect(new URL(String(graph.mock.calls[1][0])).hostname).toBe(
    'graph.facebook.com'
  );
  expect(
    new URL(String(graph.mock.calls[1][0])).searchParams.get('after')
  ).toBe('later');
});

it('distinguishes the Page subscription from the saved WACRM Messenger connection', async () => {
  mocks.messenger.mockResolvedValueOnce(null);
  mocks.integration.mockResolvedValueOnce({
    appId: '123',
    pageId: '42',
    pageAccessToken: 'page-token',
    appSecret: 'secret',
  });
  graph.mockResolvedValueOnce(
    Response.json({ data: [{ id: '123', subscribed_fields: ['messages'] }] })
  );
  expect(await (await check('messenger')).json()).toMatchObject({
    reason: 'messengerNotLinked',
  });
});
