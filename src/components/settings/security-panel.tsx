'use client';

import { SessionsCard } from './sessions-card';
import { SettingsPanelHead } from './settings-panel-head';
import { useTranslations } from 'next-intl';

/**
 * "Login & security" section — groups the former Profile-tab password
 * and active-sessions cards into their own dedicated home.
 */
export function SecurityPanel() {
  const t = useTranslations('Settings.security');
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />
      <div className="space-y-4">
        {/* Passwords are reset by an admin, never changed here (docs/password-resets.md). */}
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">{t('passwordManaged')}</p>
        <SessionsCard />
      </div>
    </section>
  );
}
