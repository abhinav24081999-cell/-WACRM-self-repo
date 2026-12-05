import { expect, it, vi } from 'vitest';

const rows: Record<string, unknown> = {
  whatsapp_config: [
    { phone_number_id: '111', status: 'connected', waba_id: '222' },
  ],
  ai_configs: { provider: 'gemini', model: 'flash', is_active: true },
};
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () =>
          table === 'whatsapp_config'
            ? Promise.resolve({ data: rows[table] })
            : query,
        limit: () => query,
        maybeSingle: () => Promise.resolve({ data: rows[table] }),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/meta/integration-store', () => ({
  readMetaIntegration: async () => ({
    appId: '9',
    appSecret: 'SECRET-APP',
    verifyToken: 'SECRET-VERIFY',
    pageAccessToken: 'SECRET-PAGE',
    pageId: '5',
    liveEnabled: true,
    health: { status: 'warning', error: 'webhook:no_recent_delivery' },
  }),
}));

import { helpSystemPrompt, pickDocs, workspaceStatus } from './assistant';

const doc = (name: string, text: string) => ({ name, text });

it('always keeps the product guide and adds the guides that match the question', () => {
  const docs = [
    doc('product-guide.md', 'tour'),
    doc('broadcasts.md', 'broadcast templates'),
    doc('docker.md', 'containers'),
  ];
  expect(
    pickDocs(docs, 'How do I send a broadcast?').map((d) => d.name)
  ).toEqual(['product-guide.md', 'broadcasts.md']);
});

it('stays within the size budget', () => {
  const docs = [
    doc('product-guide.md', 'x'.repeat(10)),
    doc('a-leads.md', 'leads '.repeat(50)),
    doc('b-leads.md', 'leads'),
  ];
  expect(pickDocs(docs, 'leads', 100).map((d) => d.name)).toEqual([
    'product-guide.md',
    'b-leads.md',
  ]);
});

it('describes the workspace without any secret', async () => {
  const status = await workspaceStatus('acc');
  expect(status).toContain('app secret saved');
  expect(status).toContain('webhook:no_recent_delivery');
  expect(status).toContain('gemini');
  expect(helpSystemPrompt([], status)).not.toMatch(/SECRET-/);
});
