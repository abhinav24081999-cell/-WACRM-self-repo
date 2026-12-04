import { rejectCronRequest } from '@/lib/cron-auth'
import { checkWorkspaceHealth } from '@/lib/meta/health'
import { listWorkspacesDueForHealthCheck } from '@/lib/meta/integration-store'

// Daily: checks every workspace's own Meta connection and saves the result, which the workspace's
// admins see as a banner and the platform admin as "needs attention".

export const maxDuration = 60

export async function GET(request: Request) {
  const rejected = rejectCronRequest(request)
  if (rejected) return rejected
  try {
    const workspaces = await listWorkspacesDueForHealthCheck()
    if (!workspaces.length) return new Response(null, { status: 204 })
    const totals = { checked: 0, ok: 0, warning: 0, error: 0, failed: 0 }
    // The longest-unchecked workspaces come first, so a run cut short by the deadline continues there next time.
    const deadline = Date.now() + 40_000
    for (const workspace of workspaces) {
      if (Date.now() >= deadline) break
      try {
        const result = await checkWorkspaceHealth(workspace)
        totals.checked++
        if (result.ok) totals[result.status]++
        else if (result.error.startsWith('meta_error_')) totals.error++
        else totals.failed++
      } catch {
        // One workspace's failure must not stop the check for the others.
        totals.failed++
      }
    }
    return Response.json(totals)
  } catch {
    return new Response(null, { status: 503 })
  }
}
