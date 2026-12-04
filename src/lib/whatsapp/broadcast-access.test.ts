import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const sent = vi.hoisted(() => ({ to: [] as string[] }));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: vi.fn(async ({ to }: { to: string }) => { sent.to.push(to); return { messageId: `m-${to}` }; }),
}));

import { deliverBroadcast, type BroadcastPlan } from './broadcast-core';

function fakeDb(allowed: boolean) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    update: () => chain,
    maybeSingle: async () => ({ data: { account_id: 'acc-1' }, error: null }),
    then: (resolve: (value: unknown) => void) => resolve({ count: 0, error: null }),
  };
  return {
    from: () => chain,
    rpc: vi.fn(async (name: string) => ({ data: name === 'workspace_feature_allowed' ? allowed : null, error: null })),
  } as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn> };
}

const plan = (count: number): BroadcastPlan => ({
  broadcastId: 'b1', templateName: 'promo', templateLanguage: 'en', phoneNumberId: 'p', accessToken: 't',
  templateRow: null, rejected: 0,
  planned: Array.from({ length: count }, (_, i) => ({ recipientRowId: `r${i}`, phone: `+1415555${String(i).padStart(4, '0')}`, params: [] })) as BroadcastPlan['planned'],
});

describe('deliverBroadcast workspace access', () => {
  it('sends nothing once the workspace is suspended or expired', async () => {
    sent.to = [];
    const db = fakeDb(false);
    await deliverBroadcast(db, plan(3));
    expect(sent.to).toEqual([]);
    expect(db.rpc).toHaveBeenCalledWith('workspace_feature_allowed', { p_account_id: 'acc-1', p_feature: 'campaigns' });
  });

  it('keeps sending for an active workspace', async () => {
    sent.to = [];
    await deliverBroadcast(fakeDb(true), plan(3));
    expect(sent.to).toHaveLength(3);
  });
});
