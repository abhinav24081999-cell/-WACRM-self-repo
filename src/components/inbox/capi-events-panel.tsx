'use client';

import Link from 'next/link';
import { FileText, Infinity as MetaMark } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useLeadMetaStatus } from '@/components/contacts/lead-meta-status';
import {
  CAPI_TIME,
  CapiEventList,
  CapiRetryButton,
  CapiStatusIcon,
  shownStatus,
  useCapiStatusLabel,
} from '@/components/inbox/conversation-labels';
import { buttonVariants } from '@/components/ui/button';
import { useCan } from '@/hooks/use-can';

/** The Conversions API delivery of this chat's Meta lead: latest status, failure reason, retry and history. */
export function CapiEventsPanel({
  conversationId,
}: {
  conversationId: string;
}) {
  const t = useTranslations('Inbox.conversationLabels');
  const stages = useTranslations('Contacts.leads.statuses');
  const format = useFormatter();
  const labelFor = useCapiStatusLabel();
  const isAdmin = useCan('edit-settings');
  const capi = useLeadMetaStatus([conversationId], 0, true)[conversationId];

  if (!capi)
    return <p className="text-muted-foreground px-1 text-xs">{t('noCapi')}</p>;

  const { latest } = capi;
  // A stage that was never queued has no stored event; otherwise the newest event is the latest one.
  const event = latest.status === 'not_sent' ? undefined : capi.events[0];
  const row = 'flex items-start justify-between gap-3 text-xs';

  return (
    <div className="space-y-4">
      <section className="border-border space-y-3 rounded-lg border p-3">
        <div className="flex items-start gap-2">
          <MetaMark
            aria-hidden="true"
            className="text-primary mt-0.5 size-5 shrink-0"
          />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{t('conversionStatus')}</h3>
            <p className="text-muted-foreground text-xs">{t('receiptHint')}</p>
          </div>
        </div>
        <dl className="border-border space-y-2 border-t pt-3">
          <div className={row}>
            <dt className="text-muted-foreground">{t('latestEvent')}</dt>
            <dd className="text-right font-medium">
              {latest.stage ? stages(latest.stage) : '—'}
              {event && ` · ${event.eventName}`}
            </dd>
          </div>
          <div className={row}>
            <dt className="text-muted-foreground">{t('statusLabel')}</dt>
            <dd
              className="flex items-center gap-1.5 font-medium"
              title={t(`iconHint.${shownStatus(latest)}`)}
            >
              <CapiStatusIcon event={latest} className="size-5" />
              {labelFor(latest)}
            </dd>
          </div>
          <div className={row}>
            <dt className="text-muted-foreground">{t('lastAttempt')}</dt>
            <dd className="text-right">
              {event?.attemptedAt
                ? format.dateTime(new Date(event.attemptedAt), CAPI_TIME)
                : '—'}
            </dd>
          </div>
          {latest.issue && (
            <div className={row}>
              <dt className="text-muted-foreground">{t('error')}</dt>
              <dd className="text-destructive text-right">
                {t(`issue.${latest.issue}`)}
                {event?.reason && (
                  <span className="text-muted-foreground block font-mono break-all">
                    {t('reasonCode', { reason: event.reason })}
                  </span>
                )}
              </dd>
            </div>
          )}
          {latest.status === 'not_sent' && (
            <p className="text-muted-foreground text-xs">{t('notSentHint')}</p>
          )}
        </dl>
        {((latest.status === 'failed' && latest.id) || isAdmin) && (
          <div className="flex flex-wrap gap-2">
            {latest.status === 'failed' && latest.id && (
              <CapiRetryButton eventId={latest.id} className="min-h-8" />
            )}
            {isAdmin && (
              <Link
                href="/settings?tab=conversion-feedback"
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <FileText aria-hidden="true" />
                {t('viewLogs')}
              </Link>
            )}
          </div>
        )}
      </section>

      {capi.events.length > 0 && (
        <section className="border-border rounded-lg border p-3">
          <h3 className="text-sm font-semibold">{t('eventHistory')}</h3>
          <CapiEventList events={capi.events} latestId={latest.id} withIcons />
        </section>
      )}
    </div>
  );
}
