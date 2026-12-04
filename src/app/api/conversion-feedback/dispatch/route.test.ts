import { beforeEach, expect, it, vi } from 'vitest';

const { account, deliver } = vi.hoisted(() => ({
  account: vi.fn(),
  deliver: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: account,
  toErrorResponse: () => new Response(null, { status: 401 }),
}));
vi.mock('@/lib/conversions/dispatch', () => ({
  deliverConversionsNow: deliver,
}));

import { POST } from './route';

beforeEach(() => vi.clearAllMocks());

it("delivers the caller's own workspace events and answers when the run is done", async () => {
  account.mockResolvedValue({ accountId: 'workspace', role: 'agent' });
  const response = await POST();
  expect(response.status).toBe(204);
  expect(deliver).toHaveBeenCalledWith('workspace');
});

it('refuses viewers and signed-out callers', async () => {
  account.mockResolvedValue({ accountId: 'workspace', role: 'viewer' });
  expect((await POST()).status).toBe(403);
  account.mockRejectedValue(new Error('unauthorized'));
  expect((await POST()).status).toBe(401);
  expect(deliver).not.toHaveBeenCalled();
});
