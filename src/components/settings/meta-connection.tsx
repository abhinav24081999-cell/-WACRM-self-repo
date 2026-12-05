'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ClipboardList,
  ChartNoAxesCombined,
  MessageCircle,
  MessagesSquare,
  Settings2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MetaAppSettings } from './meta-app-settings';
import { MetaConnectionDiagnostics } from './meta-connection-diagnostics';
import {
  MetaVerification,
  whatsappVerification,
  type Verification,
} from './meta-verification';
import { ConversionFeedbackSettings } from './conversion-feedback-settings';
import { WhatsAppConfig } from './whatsapp-config';
import type { SettingsSection } from './settings-sections';

const channels = {
  leads: {
    icon: ClipboardList,
    color: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
  messenger: {
    icon: MessagesSquare,
    color: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  },
  whatsapp: {
    icon: MessageCircle,
    color: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
};
type Channel = keyof typeof channels;
const serviceIds = Object.keys(channels) as Channel[];
const sharedGuide = [
  'createApp',
  'products',
  'systemUser',
  'permissions',
  'live',
  'paste',
] as const;
const overviewHref = '/settings?tab=meta';
const conversionsHref = `${overviewHref}&setup=conversions`;
const sharedHref = `${overviewHref}&setup=app`;

type PageDiagnostic = {
  step: 'token' | 'page' | 'subscriptions';
  code?: number;
  subcode?: number;
  traceId?: string;
  httpStatus?: number;
  permissions?: string[];
};

function ServiceVerification({
  channel,
  revision = 0,
}: {
  channel: Channel;
  revision?: number;
}) {
  const t = useTranslations('MetaConnection');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    revision: number;
    attempt: number;
    status: Verification;
    reason?: string;
    diagnostic?: PageDiagnostic;
  }>();
  const status =
    result?.revision === revision && result.attempt === attempt
      ? result.status
      : 'verifying';

  useEffect(() => {
    const controller = new AbortController();
    async function verify() {
      let status: Verification = 'verificationFailed';
      let reason: string | undefined;
      let diagnostic: PageDiagnostic | undefined;
      try {
        const endpoint =
          channel === 'whatsapp'
            ? '/api/whatsapp/config'
            : `/api/meta/connection/status?channel=${channel}`;
        const response = await fetch(endpoint, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.ok) {
          const payload = await response.json();
          if (typeof payload.reason === 'string') reason = payload.reason;
          if (channel === 'whatsapp') status = whatsappVerification(payload);
          else {
            diagnostic = payload.diagnostic;
            if (
              payload.status === 'connected' ||
              payload.status === 'notConfigured'
            )
              status = payload.status;
          }
        } else if (channel !== 'whatsapp') {
          reason =
            response.status === 429
              ? 'verificationRateLimited'
              : response.status === 401 || response.status === 403
                ? 'verificationAccessDenied'
                : 'providerError';
        }
      } catch {
        // The retry control handles transport failures as well as failed Meta checks.
      }
      if (!controller.signal.aborted)
        setResult({ revision, attempt, status, reason, diagnostic });
    }
    void verify();
    return () => controller.abort();
  }, [channel, revision, attempt]);

  return (
    <div className="flex flex-wrap items-center gap-1">
      <MetaVerification status={status} />
      {status === 'verificationFailed' &&
        result?.reason &&
        t.has(`recovery.${result.reason}`) && (
          <p className="text-muted-foreground basis-full text-xs">
            {t(`recovery.${result.reason}`)}
          </p>
        )}
      {status === 'verificationFailed' && result?.diagnostic && (
        <p className="text-muted-foreground basis-full text-xs break-words">
          {t(`verificationStep.${result.diagnostic.step}`)}
          {result.diagnostic.permissions?.length
            ? ` · ${result.diagnostic.permissions.join(', ')}`
            : null}
          {result.diagnostic.code !== undefined
            ? ` · Meta ${result.diagnostic.code}${result.diagnostic.subcode === undefined ? '' : `/${result.diagnostic.subcode}`}`
            : result.diagnostic.httpStatus !== undefined
              ? ` · HTTP ${result.diagnostic.httpStatus}`
              : null}
          {result.diagnostic.traceId && ` · ${result.diagnostic.traceId}`}
        </p>
      )}
      {status === 'verificationFailed' && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setAttempt((value) => value + 1)}
        >
          {t('retry')}
        </Button>
      )}
    </div>
  );
}

function ServiceIcon({ channel }: { channel: Channel }) {
  const { icon: Icon, color } = channels[channel];
  return (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-lg',
        color
      )}
    >
      <Icon aria-hidden className="size-5" />
    </span>
  );
}

export function MetaConnection({
  setup,
  onSelect,
}: {
  setup: string | null;
  onSelect: (section: SettingsSection) => void;
}) {
  const t = useTranslations('MetaConnection');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const channel = serviceIds.find((id) => id === setup);

  if (!channel && setup !== 'app' && setup !== 'conversions') {
    return (
      <section className="space-y-4">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {serviceIds.map((id) => (
            <article
              key={id}
              className="bg-card flex min-w-0 flex-col gap-3 rounded-xl border p-4"
            >
              <div className="flex items-center gap-3">
                <ServiceIcon channel={id} />
                <h3 className="font-semibold">{t(`workspace.${id}`)}</h3>
              </div>
              <ServiceVerification channel={id} />
              <Link
                href={`${overviewHref}&setup=${id}`}
                className={buttonVariants({
                  variant: 'outline',
                  className: 'mt-auto justify-between',
                })}
                aria-label={t('workspace.openService', {
                  service: t(`workspace.${id}`),
                })}
              >
                {t('open')} <ArrowRight aria-hidden />
              </Link>
            </article>
          ))}
          <article className="bg-card flex min-w-0 flex-col gap-3 rounded-xl border p-4">
            <div className="flex items-center gap-3">
              <ChartNoAxesCombined aria-hidden className="size-5" />
              <h3 className="font-semibold">{t('workspace.conversions')}</h3>
            </div>
            <Link
              href={conversionsHref}
              className={buttonVariants({
                variant: 'outline',
                className: 'mt-auto justify-between',
              })}
              aria-label={t('workspace.openService', {
                service: t('workspace.conversions'),
              })}
            >
              {t('open')} <ArrowRight aria-hidden />
            </Link>
          </article>
        </div>
        <Link
          href={sharedHref}
          className={buttonVariants({ variant: 'ghost' })}
        >
          <Settings2 aria-hidden /> {t('workspace.shared')}
        </Link>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <Link
        href={overviewHref}
        replace
        className={buttonVariants({ variant: 'ghost', className: '-ml-2' })}
      >
        <ArrowLeft aria-hidden /> {t('workspace.back')}
      </Link>
      {setup === 'conversions' ? (
        <ConversionFeedbackSettings />
      ) : channel === 'whatsapp' ? (
        <WhatsAppConfig />
      ) : channel ? (
        <>
          <header className="flex flex-wrap items-center gap-3">
            <ServiceIcon channel={channel} />
            <h2 className="mr-auto text-lg font-semibold">
              {t(`workspace.${channel}`)}
            </h2>
            <ServiceVerification channel={channel} revision={revision} />
          </header>
          <MetaAppSettings channel={channel} onChanged={refresh} />
          <Link
            href={sharedHref}
            className={buttonVariants({ variant: 'ghost' })}
          >
            <Settings2 aria-hidden /> {t('workspace.shared')}
          </Link>
          <details className="group bg-card rounded-xl border p-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium [&::-webkit-details-marker]:hidden">
              {t('workspace.guide')}{' '}
              <ChevronDown
                aria-hidden
                className="size-4 transition-transform group-open:rotate-180"
              />
            </summary>
            <p className="text-muted-foreground mt-3 text-sm">
              {t(`workspace.${channel}Guide`)}
            </p>
          </details>
        </>
      ) : (
        <>
          <MetaAppSettings onChanged={refresh} />
          <details className="bg-card rounded-xl border p-4">
            <summary className="cursor-pointer font-medium">
              {t('workspace.guide')}
            </summary>
            <ol className="text-muted-foreground mt-3 list-decimal space-y-2 pl-5 text-sm">
              {sharedGuide.map((key) => (
                <li key={key}>{t(`guide.${key}`)}</li>
              ))}
            </ol>
            <p className="text-muted-foreground mt-3 text-xs">
              {t('guide.ownership')}
            </p>
          </details>
          <details className="bg-card rounded-xl border p-4">
            <summary className="cursor-pointer font-medium">
              {t('workspace.diagnostics')}
            </summary>
            <div className="mt-3">
              <MetaConnectionDiagnostics key={revision} onSelect={onSelect} />
            </div>
          </details>
        </>
      )}
    </section>
  );
}
