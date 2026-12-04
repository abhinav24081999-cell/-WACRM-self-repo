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
    | 'appTitle'
    | 'formsTitle'
    | 'crmTitle'
    | 'whatsappTitle'
    | 'socialTitle'
    | 'testTitle';
  fields: Field[];
};
const groups: Group[] = [
  { title: 'appTitle', fields: ['appId', 'appSecret'] },
  { title: 'formsTitle', fields: ['pageId', 'pageAccessToken'] },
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
export function MetaAppSettings({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations('MetaApp');
  const fieldId = useId();
  const [integration, setIntegration] = useState<Integration | null>(null);
  const [values, setValues] = useState<Partial<Record<Field, string>>>({});
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    let active = true;
    void fetch('/api/meta/integration', { cache: 'no-store' })
      .then((response) =>
        response.ok ? (response.json() as Promise<Integration>) : null
      )
      .then((data) => {
        if (!active || !data) return;
        setIntegration(data);
        setValues(
          Object.fromEntries(
            plainFields.map((field) => [field, data[field] ?? ''])
          )
        );
      })
      .catch(() => undefined);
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
    if (await call('PUT', values)) {
      toast.success(t('saved'));
      setRevision((value) => value + 1);
      onChanged();
    }
  }

  async function subscribe() {
    const result = await call('POST', { action: 'subscribe_page' });
    if (result)
      toast.success(
        result.pageName
          ? t('subscribedTo', { page: result.pageName })
          : t('subscribed')
      );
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

  if (!integration) return null;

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
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <section className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>

      <div className="bg-muted space-y-2 rounded-lg p-3 text-sm">
        <p className="font-medium">{t('webhookTitle')}</p>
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
      </div>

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
            {group.title === 'formsTitle' && (
              <p className="text-muted-foreground text-sm">
                {t('socialStatus', {
                  messenger: integration.social.messenger ?? t('socialNone'),
                  instagram: integration.social.instagram ?? t('socialNone'),
                })}
                <span className="block text-xs">{t('socialHelp')}</span>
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
            disabled={
              busy || !integration.pageId || !integration.saved.pageAccessToken
            }
            onClick={() => void subscribe()}
          >
            {t('subscribe')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              busy ||
              !integration.pageId ||
              !integration.saved.pageAccessToken ||
              !integration.saved.appSecret
            }
            onClick={() => void connectSocial()}
          >
            {t('connectSocial')}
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
        </div>
      </form>

      {checks && (
        <ul className="space-y-1 text-sm" role="status">
          {Object.entries(checks).map(([name, result]) => (
            <li
              key={name}
              className={
                result === 'ok'
                  ? ''
                  : result === 'missing'
                    ? 'text-muted-foreground'
                    : 'text-destructive'
              }
            >
              {t(`checks.${name}`)}:{' '}
              {result === 'ok'
                ? t('checkOk')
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
