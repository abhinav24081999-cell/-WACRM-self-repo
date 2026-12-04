'use client';

import { ResetPasswordButton } from '@/components/users/reset-password-button';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Operator = { userId: string; role: 'owner' | 'support'; email: string | null; name: string | null };
type Data = { role: 'owner' | 'support'; me: string; deploymentOwner: boolean; operators: Operator[] };

/** Who else can open this admin panel: owners change everything, support only looks. */
export function OperatorsPanel({ readOnly }: { readOnly: boolean }) {
  const t = useTranslations('PlatformOperators');
  const [data, setData] = useState<Data | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/platform-admin/operators', { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<Data>) : null))
      .then((result) => { if (active) setData(result); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [revision]);

  async function call(input: RequestInfo, init: RequestInit) {
    setBusy(true);
    try {
      const response = await fetch(input, init);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        toast.error(t.has(`errors.${body.error}`) ? t(`errors.${body.error}`) : t('errors.generic'));
        return false;
      }
      setRevision((value) => value + 1);
      return true;
    } catch {
      toast.error(t('errors.generic'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const ok = await call('/api/platform-admin/operators', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: values.get('email'), role: values.get('role') }),
    });
    if (ok) {
      toast.success(t('added'));
      form.reset();
    }
  }

  if (!data) return null;
  const canEdit = !readOnly && data.role === 'owner';

  return (
    <Card className="gap-0 py-0">
      <div className="border-border border-b px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold">{t('title')}</h2>
        <p className="text-muted-foreground mt-1 text-xs">{t('description')}</p>
      </div>
      <ul className="divide-border divide-y">
        {data.operators.length === 0 && (
          <li className="text-muted-foreground px-4 py-3 text-sm sm:px-5">{t('none')}</li>
        )}
        {data.operators.map((operator) => (
          <li key={operator.userId} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-medium wrap-anywhere">{operator.name ?? operator.email ?? operator.userId}</p>
              <p className="text-muted-foreground text-xs wrap-anywhere">
                {t(`role_${operator.role}`)}
                {operator.name && operator.email ? ` · ${operator.email}` : null}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && operator.userId !== data.me && (operator.role === 'support' || data.deploymentOwner) && (
                <ResetPasswordButton
                  endpoint={`/api/platform-admin/users/${operator.userId}/password`}
                  person={operator.name ?? operator.email ?? operator.userId}
                  disabled={busy}
                />
              )}
              {canEdit && operator.userId !== data.me && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void call(`/api/platform-admin/operators?userId=${operator.userId}`, { method: 'DELETE' })}
                >
                  {t('remove')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form onSubmit={add} className="border-border grid gap-2 border-t px-4 py-4 sm:px-5">
          <Label htmlFor="operator-email">{t('email')}</Label>
          <Input id="operator-email" name="email" type="email" required maxLength={254} disabled={busy} />
          <Label htmlFor="operator-role">{t('role')}</Label>
          <select
            id="operator-role"
            name="role"
            defaultValue="support"
            disabled={busy}
            className="border-input bg-background h-9 rounded-md border px-2 text-sm"
          >
            <option value="support">{t('role_support')}</option>
            <option value="owner">{t('role_owner')}</option>
          </select>
          <p className="text-muted-foreground text-xs">{t('loginNeeded')}</p>
          <Button type="submit" disabled={busy} className="justify-self-end">{t('add')}</Button>
        </form>
      )}
    </Card>
  );
}
