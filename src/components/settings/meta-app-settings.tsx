'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Integration = {
  webhookUrl: string;
  verifyToken: string | null;
  appId: string | null;
  appName: string | null;
  pageId: string | null;
  crmDatasetId: string | null;
  crmTestCode: string | null;
  whatsappBusinessAccountId: string | null;
  whatsappDatasetId: string | null;
  whatsappTestCode: string | null;
  messengerDatasetId: string | null;
  messengerTestCode: string | null;
  instagramDatasetId: string | null;
  instagramTestCode: string | null;
  liveEnabled: boolean;
  social: { messenger: string | null; instagram: string | null };
  saved: Record<
    | 'appSecret'
    | 'pageAccessToken'
    | 'adsAccessToken'
    | 'crmAccessToken'
    | 'whatsappAccessToken',
    boolean
  >;
};

const plainFields = [
  'appId',
  'pageId',
  'crmDatasetId',
  'crmTestCode',
  'whatsappTestCode',
  'messengerTestCode',
  'instagramTestCode',
] as const;
const secretFields = [
  'appSecret',
  'pageAccessToken',
  'adsAccessToken',
  'crmAccessToken',
  'whatsappAccessToken',
] as const;
type Field = (typeof plainFields)[number] | (typeof secretFields)[number];

type Group = {
  title:
    'appTitle' | 'crmTitle' | 'whatsappTitle' | 'socialTitle' | 'testTitle';
  fields: Field[];
};
const groups: Group[] = [
  { title: 'appTitle', fields: ['appId', 'appSecret'] },
  { title: 'crmTitle', fields: ['crmDatasetId', 'crmAccessToken'] },
  { title: 'whatsappTitle', fields: ['whatsappAccessToken'] },
  { title: 'socialTitle', fields: [] },
];
// Optional extras, folded away: events go live without them.
const advancedGroup: Group = {
  title: 'testTitle',
  fields: [
    'crmTestCode',
    'whatsappTestCode',
    'messengerTestCode',
    'instagramTestCode',
    'adsAccessToken',
  ],
};

// Every product of the client's app points at the same per-workspace callback URL.
export const webhookFields = [
  ['whatsapp_business_account', 'messages'],
  ['page', 'messages, messaging_postbacks, messaging_referrals, leadgen'],
  ['instagram', 'messages, messaging_referral'],
] as const;

/** A workspace's own Meta app: its keys, Instant Form intake and the Conversions API datasets. */
export function MetaAppSettings({
  onChanged,
  channel,
}: {
  onChanged: () => void;
  channel?: 'leads' | 'messenger';
}) {
  const t = useTranslations('MetaApp');
  const fieldId = useId();
  const [integration, setIntegration] = useState<Integration | null>(null);
  const [values, setValues] = useState<Partial<Record<Field, string>>>({});
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const connection = useTranslations('MetaConnection');
  const [checks, setChecks] = useState<Record<string, string> | null>(null);
  const [fixResult, setFixResult] = useState<{
    steps: { id: string; status: 'ok' | 'fixed' | 'failed'; code?: string }[];
    prompt: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetch('/api/meta/integration', { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Integration load failed');
        return response.json() as Promise<Integration>;
      })
      .then((data) => {
        if (!active || !data) return;
        setLoadFailed(false);
        setIntegration(data);
        setValues(
          Object.fromEntries(
            plainFields.map((field) => [field, data[field] ?? ''])
          )
        );
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  async function call(method: 'PUT' | 'POST', body: object) {
    setBusy(true);
    try {
      const response = await fetch('/api/meta/integration', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result =
        response.status === 204 ? {} : await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason =
          result.error === 'invalid_field' && result.field
            ? t('invalidField', { field: t(`fields.${result.field}`) })
            : t.has(`errors.${result.error}`)
              ? t(`errors.${result.error}`)
              : t('errors.generic');
        toast.error(result.detail ? `${reason} ${result.detail}` : reason);
        return null;
      }
      return result;
    } catch {
      toast.error(t('errors.generic'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const { pageId, pageAccessToken, ...sharedValues } = values;
    if (
      await call('PUT', channel ? { pageId, pageAccessToken } : sharedValues)
    ) {
      toast.success(channel ? connection('workspace.saved') : t('saved'));
      setRevision((value) => value + 1);
      onChanged();
    }
  }

  async function subscribe() {
    const result = await call('POST', { action: 'subscribe_page' });
    if (result) {
      toast.success(
        result.pageName
          ? t('subscribedTo', { page: result.pageName })
          : t('subscribed')
      );
      onChanged();
    }
  }

  async function connectSocial() {
    const result = await call('POST', { action: 'connect_social' });
    if (result) {
      toast.success(
        t('socialConnected', {
          messenger: result.messenger,
          instagram: result.instagram ?? t('socialNone'),
        })
      );
      setRevision((value) => value + 1);
      onChanged();
    }
  }

  async function findDataset() {
    const result = await call('POST', { action: 'whatsapp_dataset' });
    if (result) {
      toast.success(t('datasetReady', { dataset: result.whatsappDatasetId }));
      setRevision((value) => value + 1);
      onChanged();
    }
  }

  async function findSocialDatasets() {
    const result = await call('POST', { action: 'social_datasets' });
    if (result) {
      toast.success(
        t('socialDatasets', {
          messenger: result.messengerDatasetId ?? t('socialNone'),
          instagram: result.instagramDatasetId ?? t('socialNone'),
        })
      );
      setRevision((value) => value + 1);
      onChanged();
    }
  }

  async function check() {
    const result = await call('POST', { action: 'check' });
    if (result) setChecks(result);
  }

  async function fix() {
    const result = await call('POST', { action: 'fix' });
    if (!result) return;
    setFixResult({ steps: result.steps ?? [], prompt: result.prompt ?? null });
    setChecks(result.checks ?? null);
    setRevision((value) => value + 1);
    onChanged();
  }

  async function copyPrompt(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success(t('fixPromptCopied'));
    } catch {
      toast.error(t('errors.generic'));
    }
  }

  if (!integration) {
    return loadFailed ? (
      <div className="space-y-2 rounded-lg border p-4">
        <p role="alert" className="text-sm">
          {connection('loadFailed')}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setLoadFailed(false);
            setRevision((value) => value + 1);
          }}
        >
          {connection('retry')}
        </Button>
      </div>
    ) : (
      <p role="status" className="text-muted-foreground text-sm">
        {connection('loading')}
      </p>
    );
  }

  const saved = integration.saved;

  function renderFields(fields: Field[]) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => {
          const isSecret = (secretFields as readonly string[]).includes(field);
          const isSaved =
            isSecret && saved[field as (typeof secretFields)[number]];
          return (
            <div key={field} className="min-w-0 space-y-1">
              <Label htmlFor={`${fieldId}-${field}`}>
                {t(`fields.${field}`)}
              </Label>
              <Input
                id={`${fieldId}-${field}`}
                type={isSecret ? 'password' : 'text'}
                autoComplete="off"
                inputMode={
                  field === 'appId' ||
                  field === 'pageId' ||
                  field === 'crmDatasetId'
                    ? 'numeric'
                    : undefined
                }
                placeholder={
                  isSaved
                    ? t('savedSecret')
                    : isSecret
                      ? t('notSaved')
                      : undefined
                }
                value={values[field] ?? ''}
                onChange={(event) =>
                  setValues({ ...values, [field]: event.target.value })
                }
              />
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">
                  {t('fieldHelpLabel')}
                </summary>
                <p className="mt-1">{t(`fieldHelp.${field}`)}</p>
              </details>
            </div>
          );
        })}
      </div>
    );
  }

  if (channel) {
    const pageChanged =
      (values.pageId ?? '') !== (integration.pageId ?? '') ||
      Boolean(values.pageAccessToken);
    return (
      <form onSubmit={save} className="bg-card space-y-4 rounded-xl border p-4">
        <fieldset disabled={busy} className="space-y-3">
          <legend className="pb-2 font-medium">
            {connection('workspace.pageCredentials')}
          </legend>
          {renderFields(['pageId', 'pageAccessToken'])}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!pageChanged}>
              {connection('workspace.save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={
                pageChanged ||
                !integration.pageId ||
                !saved.pageAccessToken ||
                (channel === 'messenger' && !saved.appSecret)
              }
              onClick={channel === 'leads' ? subscribe : connectSocial}
            >
              {t(channel === 'leads' ? 'subscribe' : 'connectSocial')}
            </Button>
          </div>
        </fieldset>
      </form>
    );
  }

  return (
    <section className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>

      <details className="bg-muted space-y-2 rounded-lg p-3 text-sm">
        <summary className="cursor-pointer font-medium">
          {t('webhookTitle')}
        </summary>
        <p className="text-muted-foreground">{t('webhookHelp')}</p>
        <dl className="grid gap-1 sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt className="text-muted-foreground">{t('callbackUrl')}</dt>
          <dd className="font-mono text-xs break-all">
            {integration.webhookUrl}
          </dd>
          <dt className="text-muted-foreground">{t('verifyToken')}</dt>
          <dd className="font-mono text-xs break-all">
            {integration.verifyToken ?? t('verifyTokenAfterSave')}
          </dd>
          <dt className="text-muted-foreground">{t('fieldName')}</dt>
          <dd className="space-y-0.5 font-mono text-xs">
            {webhookFields.map(([object, fields]) => (
              <p key={object}>
                {object}: {fields}
              </p>
            ))}
          </dd>
        </dl>
      </details>

      <form onSubmit={save} className="space-y-4">
        {groups.map((group) => (
          <fieldset key={group.title} className="space-y-2" disabled={busy}>
            <legend className="font-medium">{t(group.title)}</legend>
            {group.title === 'appTitle' && (
              <p className="text-muted-foreground text-sm">
                {integration.appName
                  ? t('appConnected', { name: integration.appName })
                  : t('appHelp')}
              </p>
            )}
            {group.title === 'whatsappTitle' && (
              <p className="text-muted-foreground text-sm">
                {integration.whatsappDatasetId
                  ? t('whatsappDataset', {
                      dataset: integration.whatsappDatasetId,
                      account: integration.whatsappBusinessAccountId ?? '',
                    })
                  : t('whatsappDatasetMissing')}
              </p>
            )}
            {group.title === 'socialTitle' && (
              <p className="text-muted-foreground text-sm">
                {integration.messengerDatasetId ||
                integration.instagramDatasetId
                  ? t('socialDatasets', {
                      messenger:
                        integration.messengerDatasetId ?? t('socialNone'),
                      instagram:
                        integration.instagramDatasetId ?? t('socialNone'),
                    })
                  : t('socialDatasetsMissing')}
              </p>
            )}
            {group.fields.length > 0 && renderFields(group.fields)}
          </fieldset>
        ))}
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t('testTitle')}
          </summary>
          <p className="text-muted-foreground mt-2 text-sm">{t('testHelp')}</p>
          <div className="mt-3">{renderFields(advancedGroup.fields)}</div>
        </details>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {t('save')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void findDataset()}
          >
            {t('findDataset')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              busy ||
              (!integration.social.messenger && !integration.social.instagram)
            }
            onClick={() => void findSocialDatasets()}
          >
            {t('findSocialDatasets')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void check()}
          >
            {t('check')}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void fix()}>
            {t('fix')}
          </Button>
        </div>
      </form>

      {fixResult && (
        <div className="space-y-2 rounded-lg border p-4" role="status">
          <p className="text-sm font-medium">{t('fixTitle')}</p>
          <ul className="space-y-1 text-sm">
            {fixResult.steps.map((item) => (
              <li
                key={item.id}
                className={item.status === 'failed' ? 'text-destructive' : ''}
              >
                {t(`fixSteps.${item.id}`)}: {t(`fixStatus.${item.status}`)}
                {item.code ? ` (${item.code})` : ''}
              </li>
            ))}
          </ul>
          {fixResult.prompt ? (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">
                {t('fixPromptHelp')}
              </p>
              <textarea
                readOnly
                aria-label={t('fixPromptLabel')}
                value={fixResult.prompt}
                className="bg-muted h-48 w-full rounded-md p-3 font-mono text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void copyPrompt(fixResult.prompt!)}
              >
                {t('fixPromptCopy')}
              </Button>
            </div>
          ) : (
            <p className="text-sm">{t('fixAllGood')}</p>
          )}
        </div>
      )}

      {checks && (
        <ul className="space-y-1 text-sm" role="status">
          {Object.entries(checks).map(([name, result]) => (
            <li
              key={name}
              className={
                result === 'ok'
                  ? ''
                  : result === 'missing' || result === 'configured'
                    ? 'text-muted-foreground'
                    : 'text-destructive'
              }
            >
              {t(`checks.${name}`)}:{' '}
              {result === 'ok'
                ? t('checkOk')
                : result === 'configured'
                  ? t('crmConfigured')
                  : result === 'missing'
                    ? t('checkMissing')
                    : result}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">{t('stagesHelp')}</p>
    </section>
  );
}
