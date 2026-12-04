import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { drainConversionQueue } from './worker';

/**
 * Sends waiting Qualified/Converted events now instead of at the next scheduled run. A per-workspace
 * budget keeps a burst of status changes from becoming a run per change; the scheduled runs catch the rest.
 * The worker itself skips suspended workspaces and those without the Conversions API feature.
 */
export async function deliverConversionsNow(accountId: string) {
  if (
    !(
      await checkRateLimit(
        `capi-dispatch:${accountId}`,
        RATE_LIMITS.capiDispatch
      )
    ).success
  )
    return;
  try {
    await drainConversionQueue(accountId, Date.now() + 15_000);
  } catch (error) {
    console.error('[capi] Immediate conversion delivery failed', error);
  }
}
