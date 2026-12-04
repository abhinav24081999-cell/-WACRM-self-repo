import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { getPlatformOperator, isSharedPreview } from '@/lib/auth/platform-admin';
import { buttonVariants } from '@/components/ui/button';
import { getPlanHistory, getPlans } from '../plan-data';
import { PlanCatalog } from './plan-catalog';

export default async function PlatformPlansPage() {
  const operator = await getPlatformOperator();
  if (!operator) redirect('/dashboard');
  const t = await getTranslations('WorkspacePlans');
  const format = await getFormatter();
  const preview = isSharedPreview();
  const [plans, history] = await Promise.all([getPlans(preview), getPlanHistory(preview)]);
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <Link
        href="/platform-admin"
        className={buttonVariants({ variant: 'ghost', className: 'h-10' })}
      >
        <ArrowLeft aria-hidden="true" />
        {t('backToAdmin')}
      </Link>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight">
        {t('title')}
      </h1>
      <p className="text-muted-foreground mt-2 mb-5 text-sm">
        {t('description')}
      </p>
      {preview && (
        <p className="bg-muted mb-5 rounded-lg border px-4 py-3 text-sm">
          {t('preview')}
        </p>
      )}
      {plans ? (
        <PlanCatalog plans={plans} readOnly={preview || operator.role !== 'owner'} />
      ) : (
        <p role="alert" className="text-destructive text-sm">
          {t('loadFailed')}
        </p>
      )}
      {history && (
        <section className="mt-8">
          <h2 className="font-semibold">{t('history')}</h2>
          {history.length ? (
            <ul className="divide-border mt-3 divide-y rounded-lg border text-sm">
              {history.map((entry) => (
                <li key={entry.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
                  <span>
                    {t(`history_${entry.action}`, { name: entry.plan_name })}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {entry.actor ?? t('unknownActor')} ·{' '}
                    {format.dateTime(new Date(entry.created_at), { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground mt-2 text-sm">{t('noHistory')}</p>
          )}
        </section>
      )}
    </main>
  );
}
