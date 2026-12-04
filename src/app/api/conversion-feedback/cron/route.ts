import { rejectCronRequest } from '@/lib/cron-auth'
import { feedbackWorkspace } from '@/lib/conversions/providers'
import { drainConversionQueue } from '@/lib/conversions/worker'
import { listMetaIntegrationAccounts } from '@/lib/meta/integration-store'

export const maxDuration = 60

export async function GET(request: Request) {
  const rejected = rejectCronRequest(request)
  if (rejected) return rejected
  try {
    const env = feedbackWorkspace()
    const workspaces = [...new Set([...(env ? [env] : []), ...await listMetaIntegrationAccounts()])]
    if (!workspaces.length) return new Response(null, { status: 204 })
    const totals = { processed: 0, accepted: 0, tested: 0, retrying: 0, failed: 0, needsReview: 0 }
    const deadline = Date.now() + 40_000
    let failedWorkspaces = 0
    for (const workspace of workspaces) {
      if (Date.now() >= deadline) break
      try {
        const result = await drainConversionQueue(workspace, deadline)
        for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += result[key]
      } catch {
        // One workspace's bad credentials must not stop delivery for the others.
        failedWorkspaces++
      }
    }
    if (failedWorkspaces === workspaces.length) return new Response(null, { status: 503 })
    return Response.json({ ...totals, failedWorkspaces })
  } catch {
    return new Response(null, { status: 503 })
  }
}
