'use client';
import Link from 'next/link';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Workspace } from './dashboard-data';
import type { Plan, WorkspacePlan } from '@/lib/auth/workspace-plan';
import { WorkspacePlanForm } from './workspace-plan-form';
import { MetaHealthBadge } from './meta-health-badge';
import { WorkspaceUsers } from './workspace-users';
import { useMetaProblemText } from '@/components/settings/use-meta-problem-text';

export function WorkspaceDetails({
  workspace,
  created,
  readOnly,
  plans,
  assignment,
}: {
  workspace: Workspace;
  created: string;
  readOnly: boolean;
  plans: Plan[] | null;
  assignment: WorkspacePlan | undefined;
}) {
  const t = useTranslations('PlatformDashboard');
  const commercial = useTranslations('PlatformCommercial');
  const router = useRouter();
  const describeProblem = useMetaProblemText();
  const problems = workspace.meta_problems?.split(',').filter(Boolean) ?? [];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || readOnly) return;
    const name = new FormData(event.currentTarget).get('workspace-name');
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/platform-admin/customers/${workspace.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, expectedName: workspace.name }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error ?? t('renameFailed'));
        if (res.status === 409 || res.status === 404) router.refresh();
        return;
      }
      toast.success(t('saved'));
      setOpen(false);
      router.refresh();
    } catch {
      setError(t('renameFailed'));
    } finally {
      setBusy(false);
    }
  }

  const details = [
    [t('ownerEmail'), workspace.owner_email ?? t('unavailable')],
    [t('createdOn'), created],
    [t('members'), workspace.members],
    [t('contacts'), workspace.contacts],
    [t('whatsapp'), workspace.whatsapp],
  ] as const;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) setError('');
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            className="h-10 min-w-12"
            aria-label={t('viewWorkspace', { name: workspace.name })}
          />
        }
      >
        {t('view')}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader className="pr-7">
          <DialogTitle className="text-lg wrap-anywhere">
            {workspace.name}
          </DialogTitle>
          <DialogDescription>{t('workspaceDetails')}</DialogDescription>
        </DialogHeader>
        <dl className="bg-muted/60 grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg p-3">
          {details.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="mt-1 font-medium wrap-anywhere tabular-nums">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <section className="flex flex-col gap-2 rounded-lg border p-3">
          <h3 className="text-sm font-semibold">{t('metaConnection')}</h3>
          <MetaHealthBadge workspace={workspace} />
          {workspace.meta_checked_at && (
            <p className="text-muted-foreground text-xs">
              {t('metaCheckedAt', {
                date: new Date(workspace.meta_checked_at).toLocaleString(),
              })}
            </p>
          )}
          {problems.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-amber-600 dark:text-amber-300">
              {problems.map((code) => (
                <li key={code}>{describeProblem(code)}</li>
              ))}
            </ul>
          )}
        </section>
        <WorkspaceUsers accountId={workspace.id} readOnly={readOnly} />
        {!readOnly && (
          <Link
            href={`/platform-admin/commercial/${workspace.id}`}
            className={buttonVariants({
              variant: 'outline',
              className: 'h-11 justify-self-start',
            })}
          >
            {commercial('title')}
          </Link>
        )}
        {!readOnly && (
          <form
            onSubmit={rename}
            className="flex flex-col gap-3"
            aria-busy={busy}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor={`name-${workspace.id}`}>
                {t('workspaceName')}
              </Label>
              <Input
                id={`name-${workspace.id}`}
                name="workspace-name"
                key={workspace.name}
                defaultValue={workspace.name}
                maxLength={100}
                required
                disabled={busy}
                className="h-11"
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="h-11 self-end" disabled={busy}>
              {busy ? t('saving') : t('save')}
            </Button>
          </form>
        )}
        {plans && (
          <WorkspacePlanForm
            accountId={workspace.id}
            plans={plans}
            assignment={assignment}
            readOnly={readOnly}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
