import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { feedbackWorkspace } from '@/lib/conversions/providers'
import { drainConversionQueue } from '@/lib/conversions/worker'
import { listMetaIntegrationAccounts } from '@/lib/meta/integration-store'

export const maxDuration = 60

export async function GET(request: Request) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const legacy = request.headers.get('x-cron-secret')
  const cronSecret = process.env.CRON_SECRET
  const automationSecret = process.env.AUTOMATION_CRON_SECRET
  if (!cronSecret && !automationSecret) return new Response(null, { status: 503 })
  const matches = (cronSecret && bearer && verifyTokenMatches(cronSecret, bearer)) ||
    (automationSecret && legacy && verifyTokenMatches(automationSecret, legacy))
  if (!matches) return new Response(null, { status: 401 })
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
