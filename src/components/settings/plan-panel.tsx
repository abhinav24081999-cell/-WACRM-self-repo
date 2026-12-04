'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { PLAN_FEATURES } from '@/lib/auth/workspace-plan';
import type { WorkspacePlanSummary } from '@/lib/platform/workspace-plan-summary';

const limitKeys = ['contacts', 'team', 'whatsapp'] as const;

/** The workspace's plan as the platform admin set it: read-only, for every member. */
export function PlanPanel() {
  const t = useTranslations('WorkspacePlanPanel');
  const format = useFormatter();
  const [summary, setSummary] = useState<WorkspacePlanSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/account/plan')
      .then((response) => (response.ok ? (response.json() as Promise<WorkspacePlanSummary>) : Promise.reject()))
      .then((data) => { if (active) setSummary(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);

  if (failed) return <p role="alert" className="text-sm text-destructive">{t('loadFailed')}</p>;
  if (!summary) return null;

  const date = (value: string) => format.dateTime(new Date(`${value}T00:00:00`), { dateStyle: 'medium' });
  const features = summary.plan?.features ?? PLAN_FEATURES;

  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('description')}</p>
      </div>

      <dl className="grid gap-x-6 gap-y-3 rounded-lg border p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('plan')}</dt>
          <dd className="font-medium">{summary.plan?.name ?? t('noPlan')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('status')}</dt>
          <dd className={cn('font-medium', (summary.state === 'expired' || summary.state === 'suspended') && 'text-destructive')}>
            {t(`state_${summary.state}`)}
            {summary.accessType ? ` · ${t(`type_${summary.accessType}`)}` : null}
            {summary.billingCycle ? ` · ${t(`cycle_${summary.billingCycle}`)}` : null}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('endsOn')}</dt>
          <dd className="font-medium">
            {summary.endsOn ? date(summary.endsOn) : t('noEnd')}
            {summary.daysLeft !== null && summary.daysLeft >= 0 ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">{t('daysLeft', { days: summary.daysLeft })}</span>
            ) : null}
          </dd>
        </div>
        {summary.startsOn ? (
          <div>
            <dt className="text-muted-foreground">{t('startsOn')}</dt>
            <dd className="font-medium">{date(summary.startsOn)}</dd>
          </div>
        ) : null}
      </dl>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('usage')}</h3>
        <ul className="grid gap-3 sm:grid-cols-3">
          {limitKeys.map((key) => {
            const used = summary.usage[key];
            const limit = summary.limits[key];
            const full = limit !== null && used >= limit;
            return (
              <li key={key} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{t(`limit_${key}`)}</p>
                <p className={cn('mt-1 text-lg font-semibold tabular-nums', full && 'text-amber-600 dark:text-amber-300')}>
                  {limit === null ? t('usedUnlimited', { used }) : t('usedOf', { used, limit })}
                </p>
                {limit !== null ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div className={cn('h-full rounded-full', full ? 'bg-amber-500' : 'bg-primary')}
                      style={{ width: `${limit === 0 ? 100 : Math.min(100, (used / limit) * 100)}%` }} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('features')}</h3>
        <ul className="flex flex-wrap gap-2 text-sm">
          {PLAN_FEATURES.map((feature) => {
            const included = features.includes(feature);
            return (
              <li key={feature} className={cn('rounded-full border px-3 py-1', !included && 'text-muted-foreground line-through')}>
                {t(`feature_${feature}`)}
              </li>
            );
          })}
        </ul>
      </div>

      <p className="text-xs text-muted-foreground">{t('contact')}</p>
    </section>
  );
}
