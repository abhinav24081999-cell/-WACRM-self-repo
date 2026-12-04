'use client';

import { AlertCircle, Circle, CircleCheck, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const states = {
  verifying: {
    icon: Loader2,
    style: 'text-muted-foreground [&>svg]:animate-spin',
  },
  connected: {
    icon: CircleCheck,
    style: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  notConfigured: { icon: Circle, style: 'bg-muted text-muted-foreground' },
  verificationFailed: {
    icon: AlertCircle,
    style: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  },
};

export type Verification = keyof typeof states;

export function whatsappVerification(payload: {
  verified?: boolean;
  reason?: string;
}): Verification {
  if (payload.verified === true) return 'connected';
  return payload.reason === 'no_config'
    ? 'notConfigured'
    : 'verificationFailed';
}

export function MetaVerification({ status }: { status: Verification }) {
  const t = useTranslations('MetaConnection.workspace');
  const { icon: Icon, style } = states[status];
  return (
    <span
      role="status"
      className={cn(
        'inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium',
        style
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {t(status)}
    </span>
  );
}
