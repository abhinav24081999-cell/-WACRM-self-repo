import { rejectCronRequest } from '@/lib/cron-auth'
import { feedbackWorkspace } from '@/lib/conversions/providers'
import { drainFairly, rotate } from '@/lib/conversions/fair-drain'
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
    // A random starting workspace each run, then an equal share of the time for each.
    const order = rotate(workspaces, Math.floor(Math.random() * workspaces.length))
    const { totals, failedWorkspaces, unfinished } = await drainFairly(order, drainConversionQueue, {
      deadline: Date.now() + 40_000,
    })
    if (failedWorkspaces === workspaces.length) return new Response(null, { status: 503 })
    return Response.json({ ...totals, failedWorkspaces, unfinished })
  } catch {
    return new Response(null, { status: 503 })
  }
}
