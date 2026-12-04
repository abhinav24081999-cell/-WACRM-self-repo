'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Gives someone a temporary password after a confirmation. The password is shown once; the person
 * must choose their own at the next sign-in. See docs/password-resets.md.
 */
export function ResetPasswordButton({
  endpoint,
  person,
  disabled,
}: {
  endpoint: string;
  person: string;
  disabled?: boolean;
}) {
  const t = useTranslations('PasswordReset');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');

  function close(next: boolean) {
    setOpen(next);
    if (!next) {
      // Forget the password as soon as the dialog closes.
      setPassword('');
      setError('');
    }
  }

  async function reset() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST' });
      const body = await response.json().catch(() => null);
      if (!response.ok || typeof body?.password !== 'string') {
        const code = typeof body?.error === 'string' ? body.error : '';
        setError(
          t.has(`errors.${code}`)
            ? t(`errors.${code}`)
            : t('errors.reset_failed')
        );
        return;
      }
      setPassword(body.password);
    } catch {
      setError(t('errors.reset_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <KeyRound className="h-3.5 w-3.5" aria-hidden />
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {password ? t('doneTitle') : t('confirmTitle')}
            </DialogTitle>
            <DialogDescription>
              {password
                ? t('doneDesc', { person })
                : t('confirmDesc', { person })}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {password && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="temporary-password">
                {t('temporaryPassword')}
              </Label>
              <Input
                id="temporary-password"
                value={password}
                readOnly
                className="h-11 font-mono"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(password)
                    .catch(() => undefined)
                }
              >
                {t('copy')}
              </Button>
            </div>
          )}
          <DialogFooter>
            {password ? (
              <Button type="button" onClick={() => close(false)}>
                {t('done')}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => close(false)}
                >
                  {t('cancel')}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void reset()}
                >
                  {busy ? t('resetting') : t('confirm')}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
