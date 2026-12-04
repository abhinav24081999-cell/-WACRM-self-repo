import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { getWorkspacePlanSummary } from '@/lib/platform/workspace-plan-summary';

// The workspace's own plan, limits, usage and end date, for every member. Read-only.
export async function GET() {
  try {
    const { accountId } = await requireRole('viewer');
    const summary = await getWorkspacePlanSummary(accountId);
    return Response.json(summary, { headers: { 'Cache-Control': 'private, max-age=300' } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
