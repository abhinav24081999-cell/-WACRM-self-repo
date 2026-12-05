'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { createClient } from '@/lib/supabase/client';
import { instantFormEventDefaults } from '@/lib/conversions/meta-defaults';
import { cn } from '@/lib/utils';

const sources = [
  'meta_instant_form',
  'whatsapp',
  'instagram_dm',
  'messenger',
  'google_lead_form',
  'website_form',
] as const;
const metaChannels = [
  'meta_instant_form',
  'whatsapp',
  'instagram_dm',
  'messenger',
] as const;
type Source = (typeof sources)[number];
const datasetCheckKey: Partial<Record<Source, string>> = {
  meta_instant_form: 'crmDataset',
  whatsapp: 'whatsappDataset',
  instagram_dm: 'instagramDataset',
  messenger: 'messengerDataset',
};
const standardStages = ['qualified', 'converted'] as const;
type Stage = keyof typeof instantFormEventDefaults;
const instantFormStages = Object.keys(instantFormEventDefaults) as Stage[];
type Delivery = 'manual' | 'automatic' | 'off';
type Rule = {
  source: Source;
  stage: Stage;
  destination: string;
  delivery: Delivery;
};
type Event = Omit<Rule, 'delivery'> & {
  id: string;
  event_time: string;
  state: string;
  attempts: number;
  reason: string | null;
  test_mode: boolean;
  sent_at: string | null;
};
type Connection = {
  available: boolean;
  sources: Source[];
  sendEnabled: boolean;
  metaTestSources: Source[];
  /** When Meta last accepted an event from each source. Setup alone is not proof of delivery. */
  lastTested?: Partial<Record<Source, string>>;
  lastAccepted: Partial<Record<Source, string>>;
};
type ChannelStatus = 'working' | 'testing' | 'paused' | 'setup';

const initialRule: Rule = {
  source: 'meta_instant_form',
  stage: 'qualified',
  destination: '',
  delivery: 'automatic',
};
const selectClass =
  'h-8 w-full rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-ring';
const statusDot: Record<ChannelStatus, string> = {
  working: 'bg-primary',
  testing: 'bg-sky-500',
  paused: 'bg-amber-400',
  setup: 'bg-muted-foreground/40',
};

function isGoogle(source: Source) {
  return source === 'google_lead_form' || source === 'website_form';
}

/**
 * Qualified and Converted reach Meta on their own as soon as a channel is connected. This page shows
 * which channels work, holds the one "Send to Meta" switch and lists recent events. Keys live on the
 * Meta connection page; rule tweaks and the Instant Form import sit under Advanced.
 */
export function ConversionFeedbackSettings() {
  const t = useTranslations('ConversionFeedback');
  const lead = useTranslations('Contacts.leads');
  const format = useFormatter();
  const { accountId } = useAuth();
  const canEdit = useCan('edit-settings');
  const [rules, setRules] = useState<Rule[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [datasetChecks, setDatasetChecks] = useState<Record<
    string,
    string
  > | null>(null);
  const [checkingDatasets, setCheckingDatasets] = useState(false);

  useEffect(() => {
    if (!accountId || !canEdit) return;
    let active = true;
    const db = createClient();
    void Promise.all([
      db
        .from('conversion_feedback_rules')
        .select('source,stage,destination,delivery')
        .eq('account_id', accountId)
        .order('source'),
      db
        .from('conversion_feedback_events')
        .select(
          'id,source,stage,destination,test_mode,event_time,state,attempts,reason,sent_at'
        )
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(25),
      fetch('/api/conversion-feedback', { cache: 'no-store' }).then(
        (response) => (response.ok ? response.json() : null)
      ),
    ])
      .then(([mapping, log, setup]) => {
        if (!active) return;
        setRules((mapping.data as Rule[]) ?? []);
        setEvents((log.data as Event[]) ?? []);
        setConnection(setup);
        setLoadError(Boolean(mapping.error || log.error || !setup));
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [accountId, canEdit, revision]);

  async function verifyDatasets() {
    setCheckingDatasets(true);
    setDatasetChecks(null);
    try {
      const response = await fetch('/api/meta/integration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check' }),
      });
      if (!response.ok) throw new Error();
      setDatasetChecks(await response.json());
    } catch {
      toast.error(t('datasetCheckFailed'));
    } finally {
      setCheckingDatasets(false);
    }
  }

  async function setSending(enabled: boolean) {
    setBusy(true);
    try {
      const response = await fetch('/api/meta/integration', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ liveEnabled: enabled }),
      });
      if (!response.ok) throw new Error();
      toast.success(t(enabled ? 'sendingOn' : 'sendingOff'));
      setRevision((value) => value + 1);
    } catch {
      toast.error(t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function retry(eventId: string) {
    setBusy(true);
    try {
      const response = await fetch('/api/conversion-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', eventId }),
      });
      if (!response.ok) throw new Error();
      // The retried event goes out now instead of waiting for the next scheduled run.
      const sent = await fetch('/api/conversion-feedback/dispatch', {
        method: 'POST',
      }).then(
        (result) => result.ok,
        () => false
      );
      // A requeued event that could not go out now is picked up by the scheduled run.
      toast.success(t(sent ? 'retried' : 'requeued'));
      setRevision((value) => value + 1);
    } catch {
      toast.error(t('runError'));
    } finally {
      setBusy(false);
    }
  }

  if (!canEdit)
    return <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>;
  if (!connection && !loadError) return null;

  const configured = connection?.sources ?? [];
  const channels: Source[] = [
    ...metaChannels,
    ...sources.filter(
      (source) => isGoogle(source) && configured.includes(source)
    ),
  ];
  const statusOf = (source: Source): ChannelStatus =>
    !configured.includes(source)
      ? 'setup'
      : !connection?.sendEnabled
        ? 'paused'
        : connection.metaTestSources.includes(source)
          ? 'testing'
          : 'working';

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-lg font-semibold">{t('title')}</h2>
            <p className="text-muted-foreground text-sm">{t('description')}</p>
          </div>
          {connection && (
            <label className="flex items-center gap-2 text-sm font-medium">
              <Switch
                aria-label={t('sendSwitch')}
                checked={connection.sendEnabled}
                disabled={busy}
                onCheckedChange={(enabled) => void setSending(enabled)}
              />
              {t('sendSwitch')}
            </label>
          )}
        </div>
        {loadError && (
          <p role="alert" className="text-destructive text-sm">
            {t('loadError')}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={checkingDatasets}
          onClick={() => void verifyDatasets()}
        >
          {t(checkingDatasets ? 'checkingDatasets' : 'verifyDatasets')}
        </Button>
        <ul className="divide-y rounded-lg border">
          {channels.map((source) => {
            const status = statusOf(source);
            const checkKey = datasetCheckKey[source];
            const datasetCheck =
              checkKey && datasetChecks
                ? (datasetChecks[checkKey] ?? 'missing')
                : null;
            return (
              <li
                key={source}
                className="flex flex-wrap items-center gap-3 p-3"
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-2.5 shrink-0 rounded-full',
                    statusDot[status]
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {lead(`sources.${source}`)}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {t(`channel.${status}`)}
                  </p>
                  {datasetCheck && (
                    <p role="status" className="text-muted-foreground text-xs">
                      {t(
                        datasetCheck === 'ok'
                          ? 'datasetVerified'
                          : datasetCheck === 'configured'
                            ? 'crmConfigured'
                            : datasetCheck === 'missing'
                              ? 'datasetMissing'
                              : 'datasetCheckFailed'
                      )}
                    </p>
                  )}
                  {status !== 'setup' && (
                    <p className="text-muted-foreground text-xs">
                      {connection?.lastAccepted?.[source]
                        ? t('lastAccepted', {
                            date: format.dateTime(
                              new Date(connection.lastAccepted[source]!),
                              'short'
                            ),
                          })
                        : t('noneAccepted')}
                    </p>
                  )}
                  {connection?.lastTested?.[source] && (
                    <p className="text-muted-foreground text-xs">
                      {t('lastTested', {
                        date: format.dateTime(
                          new Date(connection.lastTested[source]!),
                          'short'
                        ),
                      })}
                    </p>
                  )}
                </div>
                {status === 'setup' && (
                  <Link
                    href="/settings?tab=meta&setup=app"
                    className={buttonVariants({
                      size: 'sm',
                      variant: 'outline',
                    })}
                  >
                    {t('setUp')}
                  </Link>
                )}
                {status === 'testing' && (
                  <Link
                    href="/settings?tab=meta&setup=app"
                    className={buttonVariants({ size: 'sm', variant: 'ghost' })}
                  >
                    {t('goLive')}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-muted-foreground text-xs">{t('stagesHelp')}</p>
      </section>

      <section className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t('history')}</h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setRevision((value) => value + 1)}
          >
            {t('refresh')}
          </Button>
        </div>
        {!events.length && (
          <p className="text-muted-foreground text-sm">{t('empty')}</p>
        )}
        {!!events.length && (
          <ul className="divide-y">
            {events.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5">
                  <p>
                    {lead(`sources.${item.source}`)} ·{' '}
                    {lead(`statuses.${item.stage}`)} · {item.destination}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {format.dateTime(
                      new Date(item.sent_at ?? item.event_time),
                      'short'
                    )}
                    {item.test_mode && ` · ${t('testEvent')}`}
                  </p>
                  {item.reason && (
                    <p className="text-muted-foreground text-xs break-all">
                      {t('reason', { reason: item.reason })}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <strong>
                    {t.has(`states.${item.state}`)
                      ? t(`states.${item.state}`)
                      : item.state}
                  </strong>
                  {item.state === 'failed' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || !connection?.available}
                      onClick={() => void retry(item.id)}
                    >
                      {lead('retry')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer font-medium">
          {t('advanced')}
        </summary>
        <p className="text-muted-foreground mt-2 text-sm">
          {t('advancedHelp')}
        </p>
        <div className="mt-4 space-y-6">
          <RuleEditor
            rules={rules}
            available={Boolean(connection?.available)}
            onSaved={() => setRevision((value) => value + 1)}
          />
          <FormImport onImported={() => setRevision((value) => value + 1)} />
        </div>
      </details>
    </div>
  );
}

/** Event names and delivery per channel and stage. The defaults already send both stages automatically. */
function RuleEditor({
  rules,
  available,
  onSaved,
}: {
  rules: Rule[];
  available: boolean;
  onSaved: () => void;
}) {
  const t = useTranslations('ConversionFeedback');
  const lead = useTranslations('Contacts.leads');
  const id = useId();
  const [rule, setRule] = useState<Rule>(initialRule);
  const [busy, setBusy] = useState(false);
  const messaging =
    rule.source !== 'meta_instant_form' && !isGoogle(rule.source);
  // A messaging conversion is always a Purchase, a messaging qualification a QualifiedLead.
  const messagingEvent =
    rule.stage === 'converted' ? 'Purchase' : 'QualifiedLead';

  async function saveRule(restore = false) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch('/api/conversion-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          restore
            ? { action: 'restore_meta_defaults' }
            : {
                action: 'save',
                rule: {
                  ...rule,
                  destination: messaging
                    ? messagingEvent
                    : rule.destination.trim(),
                },
              }
        ),
      });
      if (!response.ok) throw new Error();
      toast.success(t('saved'));
      onSaved();
    } catch {
      toast.error(t('saveError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{t('rulesTitle')}</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!available || busy}
          onClick={() => {
            if (window.confirm(t('restoreMetaDefaultsConfirm')))
              void saveRule(true);
          }}
        >
          {t('restoreMetaDefaults')}
        </Button>
      </div>
      {!!rules.length && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {rules.map((item) => (
            <li key={`${item.source}:${item.stage}`}>
              <button
                type="button"
                className="hover:bg-muted w-full rounded-lg border p-3 text-left text-sm"
                onClick={() => setRule(item)}
              >
                {lead(`sources.${item.source}`)} ·{' '}
                {lead(`statuses.${item.stage}`)}
                <span className="text-muted-foreground block text-xs">
                  {item.destination} · {t(item.delivery)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void saveRule();
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <div className="space-y-1">
          <Label htmlFor={`${id}-source`}>{t('source')}</Label>
          <select
            id={`${id}-source`}
            className={selectClass}
            value={rule.source}
            onChange={(event) =>
              setRule({
                ...rule,
                source: event.target.value as Source,
                stage: 'qualified',
                destination: '',
              })
            }
          >
            {sources.map((source) => (
              <option key={source} value={source}>
                {lead(`sources.${source}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-stage`}>{t('stage')}</Label>
          <select
            id={`${id}-stage`}
            className={selectClass}
            value={rule.stage}
            onChange={(event) =>
              setRule({ ...rule, stage: event.target.value as Stage })
            }
          >
            {(rule.source === 'meta_instant_form'
              ? instantFormStages
              : standardStages
            ).map((value) => (
              <option key={value} value={value}>
                {lead(`statuses.${value}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-destination`}>
            {t(isGoogle(rule.source) ? 'googleAction' : 'metaEvent')}
          </Label>
          <Input
            id={`${id}-destination`}
            required
            readOnly={messaging}
            pattern={
              isGoogle(rule.source)
                ? '[1-9][0-9]{0,19}'
                : '[A-Za-z][A-Za-z0-9_ ]{0,79}'
            }
            value={messaging ? messagingEvent : rule.destination}
            onChange={(event) =>
              setRule({ ...rule, destination: event.target.value })
            }
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-delivery`}>{t('delivery')}</Label>
          <select
            id={`${id}-delivery`}
            className={selectClass}
            value={rule.delivery}
            onChange={(event) =>
              setRule({ ...rule, delivery: event.target.value as Delivery })
            }
          >
            {(['automatic', 'manual', 'off'] as const).map((value) => (
              <option key={value} value={value}>
                {t(value)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Button type="submit" disabled={busy || !available}>
            {t('save')}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Pulls Instant Form leads Meta delivered while the webhook was not set up, 20 at a time. */
function FormImport({ onImported }: { onImported: () => void }) {
  const t = useTranslations('ConversionFeedback.import');
  const id = useId();
  const [formId, setFormId] = useState('');
  const [cursor, setCursor] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function importForm(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch('/api/meta/leads/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formId: formId.trim(),
          ...(cursor && { after: cursor }),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error();
      setCursor(result.failed ? cursor : (result.next ?? ''));
      setStatus(
        `${t('result', { scanned: result.scanned, imported: result.imported, existing: result.existing, failed: result.failed })} ${t(
          result.failed ? 'retryPage' : result.next ? 'more' : 'end'
        )}`
      );
      onImported();
    } catch {
      setStatus(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="font-medium">{t('title')}</h3>
      <p className="text-muted-foreground text-sm">{t('help')}</p>
      <form onSubmit={importForm} className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-form`}>{t('formId')}</Label>
          <Input
            id={`${id}-form`}
            inputMode="numeric"
            pattern="[0-9]{1,40}"
            required
            value={formId}
            onChange={(event) => {
              setFormId(event.target.value);
              setCursor('');
              setStatus('');
            }}
          />
        </div>
        <Button type="submit" disabled={busy}>
          {t(cursor ? 'next' : 'start')}
        </Button>
      </form>
      {status && (
        <p className="text-sm" role="status">
          {status}
        </p>
      )}
    </div>
  );
}
