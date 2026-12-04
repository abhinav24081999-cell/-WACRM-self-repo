'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CAPI_STATUS_CHANGED, MetaStatusBadge } from '@/components/inbox/conversation-labels';
import { useCan } from '@/hooks/use-can';
import type { InboxLabels } from '@/lib/inbox/labels';

export const META_LEAD_SOURCES = ['whatsapp', 'instagram_dm', 'messenger', 'meta_instant_form'];

type Capi = NonNullable<InboxLabels[string]['capi']>;
const inFlight = (capi?: Capi) => capi?.events.some(event => ['pending', 'sending', 'retrying'].includes(event.status));
const pollEvery = 4_000;
const pollFor = 120_000;

/**
 * The Meta delivery status of each lead. While an event is waiting or being sent, it refreshes
 * every few seconds, so a lead marked Qualified or Converted shows Meta's answer, or the failure, on its own.
 * With `byThread`, the ids are inbox conversations instead of leads.
 */
export function useLeadMetaStatus(leadIds: string[], revision = 0, byThread = false) {
  const canView = useCan('send-messages');
  const key = leadIds.join(',');
  const [labels, setLabels] = useState<Record<string, Capi | undefined>>({});
  const [retried, setRetried] = useState(0);

  useEffect(() => {
    const onChange = () => setRetried(value => value + 1);
    window.addEventListener(CAPI_STATUS_CHANGED, onChange);
    return () => window.removeEventListener(CAPI_STATUS_CHANGED, onChange);
  }, []);

  useEffect(() => {
    const ids = key ? key.split(',') : [];
    if (!canView || !ids.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopAt = Date.now() + pollFor;
    async function load() {
      try {
        const response = await fetch('/api/inbox/labels', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(byThread ? ids : { leadIds: ids }),
        });
        if (!active || !response.ok) return;
        const body = await response.json() as InboxLabels;
        const next = Object.fromEntries(ids.map(id => [id, body[id]?.capi]));
        setLabels(next);
        if (Object.values(next).some(inFlight) && Date.now() < stopAt) timer = setTimeout(() => void load(), pollEvery);
      } catch {
        // The label is informational. The next refresh tries again.
      }
    }
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [byThread, canView, key, revision, retried]);

  return labels;
}

export function LeadMetaStatus({ leadId, source, revision }: { leadId: string; source: string; revision?: number }) {
  const t = useTranslations('Inbox.conversationLabels');
  const labels = useLeadMetaStatus(META_LEAD_SOURCES.includes(source) ? [leadId] : [], revision);
  if (!META_LEAD_SOURCES.includes(source)) return null;
  const capi = labels[leadId];
  return (
    <div className="space-y-1 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t('metaStatus')}</h3>
        {capi ? <MetaStatusBadge capi={capi} /> : <span className="text-xs text-muted-foreground">—</span>}
      </div>
      <p className="text-xs text-muted-foreground">{t('metaOnlyHint')}</p>
    </div>
  );
}
