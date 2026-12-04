'use client';

// /change-password — after an admin reset, or on a new account, the person must choose their own
// password here before anything else. The middleware sends them here; see docs/password-resets.md.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { KeyRound } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const MIN_LENGTH = 8;
const inputClass =
  'border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20';

export default function ChangePasswordPage() {
  const t = useTranslations('ChangePasswordPage');
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < MIN_LENGTH)
      return setError(t('tooShort', { min: MIN_LENGTH }));
    if (password !== confirm) return setError(t('mismatch'));
    setSaving(true);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, confirm }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const code = typeof body?.error === 'string' ? body.error : '';
        setError(
          t.has(`errors.${code}`)
            ? t(`errors.${code}`)
            : t('errors.update_failed')
        );
        return;
      }
      // Pick up the cleared flag in the session before leaving this page.
      await createClient().auth.refreshSession();
      router.replace('/dashboard');
      router.refresh();
    } catch {
      setError(t('errors.update_failed'));
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-4">
      <Card className="border-border bg-card w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
            <KeyRound className="text-primary h-6 w-6" />
          </div>
          <CardTitle className="text-foreground text-xl">
            {t('title')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('desc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={submit}
            className="flex flex-col gap-4"
            aria-busy={saving}
          >
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400"
              >
                {error}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="new-password" className="text-muted-foreground">
                {t('passwordLabel')}
              </Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                maxLength={72}
                placeholder={t('passwordPlaceholder', { min: MIN_LENGTH })}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label
                htmlFor="confirm-password"
                className="text-muted-foreground"
              >
                {t('confirmLabel')}
              </Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                maxLength={72}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                className={inputClass}
              />
            </div>
            <Button
              type="submit"
              disabled={saving}
              className="bg-primary text-primary-foreground hover:bg-primary/90 mt-2 h-10 w-full disabled:opacity-50"
            >
              {saving ? t('saving') : t('submit')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => void signOut()}
            >
              {t('signOut')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
