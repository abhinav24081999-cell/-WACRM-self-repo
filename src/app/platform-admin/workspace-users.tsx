'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ResetPasswordButton } from '@/components/users/reset-password-button';

type Member = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
  self: boolean;
};

/** Every user of one client workspace, with a password reset for platform owners. */
export function WorkspaceUsers({
  accountId,
  readOnly,
}: {
  accountId: string;
  readOnly: boolean;
}) {
  const t = useTranslations('PasswordReset');
  const roles = useTranslations('Settings.roles');
  const [members, setMembers] = useState<Member[] | null>(null);
  const [canReset, setCanReset] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/platform-admin/customers/${accountId}/members`, {
      cache: 'no-store',
    })
      .then((response) =>
        response.ok ? response.json() : Promise.reject(new Error('load_failed'))
      )
      .then((body: { members: Member[]; canReset: boolean }) => {
        if (!active) return;
        setMembers(body.members);
        setCanReset(body.canReset);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [accountId]);

  return (
    <section className="flex flex-col gap-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">{t('usersTitle')}</h3>
      {failed && <p className="text-destructive text-sm">{t('usersFailed')}</p>}
      {!members && !failed && (
        <p className="text-muted-foreground text-sm">{t('usersLoading')}</p>
      )}
      {members?.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('usersEmpty')}</p>
      )}
      <ul className="divide-y">
        {members?.map((member) => (
          <li
            key={member.userId}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                {member.name || member.email || member.userId}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {member.email ?? ''} ·{' '}
                {roles.has(member.role) ? roles(member.role) : member.role}
              </p>
            </div>
            {canReset && !member.self && (
              <ResetPasswordButton
                endpoint={`/api/platform-admin/users/${member.userId}/password`}
                person={member.name || member.email || member.userId}
                disabled={readOnly}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
