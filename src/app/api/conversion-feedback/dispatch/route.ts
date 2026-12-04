import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import { deliverConversionsNow } from '@/lib/conversions/dispatch';

export const maxDuration = 30;

/**
 * Called after someone saves a lead, so a Qualified or Converted event reaches Meta within seconds.
 * It answers once that run is done, so the page can then show Meta's answer.
 */
export async function POST() {
  try {
    const { accountId, role } = await getCurrentAccount();
    if (!hasMinRole(role, 'agent')) return new Response(null, { status: 403 });
    await deliverConversionsNow(accountId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
