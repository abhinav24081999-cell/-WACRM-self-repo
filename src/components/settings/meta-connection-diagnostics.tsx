'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { webhookFields } from './meta-app-settings';
import type { SettingsSection } from './settings-sections';
import { useMetaProblemText } from './use-meta-problem-text';

type StepId = 'app' | 'token' | 'whatsapp' | 'webhook' | 'page' | 'conversions';
type Step = {
  id: StepId;
  status: 'done' | 'attention' | 'todo';
  fixIn: 'whatsapp' | 'meta' | 'conversion-feedback';
  problems: string[];
  detail?: Record<string, unknown>;
};

const deliveryKinds = ['whatsapp', 'social', 'leads'] as const;

/** The client's own Meta setup: a checklist of what works, and the form for the app's keys below it. */
export function MetaConnectionDiagnostics({
  onSelect,
}: {
  onSelect: (section: SettingsSection) => void;
}) {
  const t = useTranslations('MetaConnection');
  const format = useFormatter();
  const [steps, setSteps] = useState<Step[] | null>(null);
  // A failed load shows why and offers a retry instead of a blank panel.
  const [loadError, setLoadError] = useState<'denied' | 'failed' | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/meta/connection', { cache: 'no-store' })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 401 || response.status === 403)
          return setLoadError('denied');
        if (!response.ok) return setLoadError('failed');
        const data = (await response.json()) as { steps: Step[] };
        if (!active) return;
        setLoadError(null);
        setSteps(data.steps);
      })
      .catch(() => {
        if (active) setLoadError('failed');
      });
    return () => {
      active = false;
    };
  }, [revision]);

  const problem = useMetaProblemText();

  async function checkTokens() {
    setBusy(true);
    try {
      const response = await fetch('/api/meta/connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_tokens' }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(
          t.has(`errors.${result.error}`)
            ? t(`errors.${result.error}`)
            : t('errors.generic')
        );
        return;
      }
      // "Need attention" alone says nothing: name each problem the check found.
      const found: string[] = Array.isArray(result.problems) ? result.problems : [];
      const description = found.length ? found.map(problem).join(' ') : undefined;
      if (result.status === 'ok') toast.success(t(`tokenResult.${result.status}`));
      else toast.warning(t(`tokenResult.${result.status}`), { description, duration: 15000 });
      setRevision((value) => value + 1);
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  const date = (value: unknown) =>
    typeof value === 'string'
      ? format.dateTime(new Date(value), { dateStyle: 'medium' })
      : '';

  if (!steps) {
    if (loadError === 'denied')
      return <p className="text-muted-foreground text-sm">{t('loadDenied')}</p>;
    if (loadError) {
      return (
        <div role="alert" className="space-y-2 rounded-lg border p-4">
          <p className="text-sm">{t('loadFailed')}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRevision((value) => value + 1)}
          >
            {t('retry')}
          </Button>
        </div>
      );
    }
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('loading')}
      </p>
    );
  }
  const done = steps.filter((step) => step.status === 'done').length;

  return (
    <section className="space-y-4">
      <p className="text-sm font-medium">
        {t('progress', { done, total: steps.length })}
      </p>

      <ol className="space-y-3">
        {steps.map((step, index) => (
          <li key={step.id} className="rounded-lg border p-4">
            <div className="flex flex-wrap items-start gap-3">
              <span
                aria-hidden
                className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', {
                  'bg-primary': step.status === 'done',
                  'bg-amber-400': step.status === 'attention',
                  'bg-muted-foreground/40': step.status === 'todo',
                })}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">
                  {index + 1}. {t(`steps.${step.id}.title`)}
                  <span className="text-muted-foreground ml-2 text-xs font-normal">
                    {t(`status.${step.status}`)}
                  </span>
                </p>
                <p className="text-muted-foreground text-sm">
                  {t(`steps.${step.id}.help`)}
                </p>
                <StepDetail step={step} date={date} />
                {step.problems.length > 0 && (
                  <ul className="list-disc pl-5 text-sm text-amber-600 dark:text-amber-300">
                    {step.problems.map((code) => (
                      <li key={code}>{problem(code)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex gap-2">
                {step.id === 'token' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void checkTokens()}
                  >
                    {t('checkTokens')}
                  </Button>
                )}
                {step.fixIn === 'conversion-feedback' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onSelect(step.fixIn)}
                  >
                    {t('open')}
                  </Button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function StepDetail({
  step,
  date,
}: {
  step: Step;
  date: (value: unknown) => string;
}) {
  const t = useTranslations('MetaConnection');
  const detail = step.detail ?? {};
  if (step.id === 'app' && detail.appName)
    return (
      <p className="text-sm">
        {t('detail.app', { name: String(detail.appName) })}
      </p>
    );
  if (step.id === 'token' && detail.checkedAt) {
    return (
      <p className="text-sm">
        {t('detail.token', {
          type: String(detail.type ?? 'unknown'),
          checked: date(detail.checkedAt),
        })}{' '}
        {!detail.expiryKnown
          ? t('detail.expiryUnknown')
          : detail.expiresAt
            ? t('detail.expires', { date: date(detail.expiresAt) })
            : t('detail.neverExpires')}
      </p>
    );
  }
  if (step.id === 'page' && (detail.messenger || detail.instagram)) {
    return (
      <p className="text-sm">
        {t('detail.page', {
          messenger: String(detail.messenger ?? t('none')),
          instagram: String(detail.instagram ?? t('none')),
        })}
      </p>
    );
  }
  if (step.id === 'webhook') {
    const deliveries = (detail.deliveries ?? {}) as Record<
      string,
      string | null
    >;
    return (
      <dl className="bg-muted grid gap-1 rounded-md p-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
        <dt className="text-muted-foreground">{t('detail.url')}</dt>
        <dd className="font-mono text-xs break-all">
          {String(detail.url ?? '')}
        </dd>
        <dt className="text-muted-foreground">{t('detail.verifyToken')}</dt>
        <dd className="font-mono text-xs break-all">
          {detail.verifyToken
            ? String(detail.verifyToken)
            : t('detail.verifyTokenMissing')}
        </dd>
        <dt className="text-muted-foreground">{t('detail.fields')}</dt>
        <dd className="space-y-0.5 font-mono text-xs">
          {webhookFields.map(([object, fields]) => (
            <p key={object}>
              {object}: {fields}
            </p>
          ))}
        </dd>
        {deliveryKinds.map((kind) => (
          <div key={kind} className="contents">
            <dt className="text-muted-foreground">{t(`deliveries.${kind}`)}</dt>
            <dd className="text-xs">
              {deliveries[kind] ? date(deliveries[kind]) : t('detail.waiting')}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  if (step.id === 'conversions')
    return (
      <p className="text-sm">
        {t(detail.live ? 'detail.live' : 'detail.test')}
      </p>
    );
  return null;
}
