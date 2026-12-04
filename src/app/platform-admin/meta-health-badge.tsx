'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { Workspace } from './dashboard-data';

type Health = 'none' | 'unchecked' | 'ok' | 'warning' | 'error';

export function metaHealth(workspace: Workspace): Health {
  if (!workspace.meta_app) return 'none';
  return workspace.meta_status ?? 'unchecked';
}

/** A client's Meta connection at a glance: health from the daily check and the channels it connected. */
export function MetaHealthBadge({ workspace }: { workspace: Workspace }) {
  const t = useTranslations('PlatformDashboard');
  const health = metaHealth(workspace);
  const channels = [
    workspace.whatsapp > 0 && 'WhatsApp',
    workspace.social?.includes('instagram') && 'Instagram',
    workspace.social?.includes('messenger') && 'Messenger',
  ].filter(Boolean);
  return (
    <div className="min-w-0 text-xs">
      <span className="flex items-center gap-1.5 font-medium">
        <span
          aria-hidden
          className={cn('size-2 shrink-0 rounded-full', {
            'bg-primary': health === 'ok',
            'bg-amber-400': health === 'warning' || health === 'unchecked',
            'bg-destructive': health === 'error',
            'bg-muted-foreground/40': health === 'none',
          })}
        />
        {t(`metaHealth_${health}`)}
      </span>
      {channels.length > 0 && (
        <span className="text-muted-foreground mt-0.5 block wrap-anywhere">
          {channels.join(' · ')}
        </span>
      )}
    </div>
  );
}
