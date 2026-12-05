import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkWorkspaceHealth } from '@/lib/meta/health'
import { readMetaIntegration } from '@/lib/meta/integration-store'
import { metaWebhookUrl } from '@/lib/meta/webhook-url'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'

// The client's Meta setup as one checklist: what is done, what needs attention, and where to fix it.
// Never returns a secret.

export const maxDuration = 30

type StepStatus = 'done' | 'attention' | 'todo'
type Step = { id: string; status: StepStatus; fixIn: 'whatsapp' | 'meta' | 'conversion-feedback'; problems: string[]; detail?: Record<string, unknown> }

async function whatsappConfig(accountId: string) {
  const { data, error } = await supabaseAdmin().from('whatsapp_config').select('phone_number_id, waba_id, status')
    .eq('account_id', accountId).limit(1).maybeSingle<{ phone_number_id: string | null; waba_id: string | null; status: string | null }>()
  if (error) throw error
  return data
}

async function socialLabels(accountId: string) {
  const { data, error } = await supabaseAdmin().from('social_connections').select('channel, label')
    .eq('account_id', accountId).returns<{ channel: 'instagram' | 'messenger'; label: string }[]>()
  if (error) throw error
  return {
    messenger: data?.find(item => item.channel === 'messenger')?.label ?? null,
    instagram: data?.find(item => item.channel === 'instagram')?.label ?? null,
  }
}

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const [row, whatsapp, social] = await Promise.all([readMetaIntegration(accountId), whatsappConfig(accountId), socialLabels(accountId)])
    const health = row?.health

    const appSaved = Boolean(row?.appId && row.appSecret)
    const tokenProblems = health?.error ? health.error.split(',').filter(Boolean) : []
    const whatsappConnected = whatsapp?.status === 'connected'
    const pageSaved = Boolean(row?.pageId && row.pageAccessToken)
    const deliveries = { whatsapp: health?.whatsappWebhookAt ?? null, social: health?.socialWebhookAt ?? null, leads: health?.leadsWebhookAt ?? null }
    const datasets = Boolean((row?.crmDatasetId && row.crmAccessToken) || row?.whatsappDatasetId
      || row?.messengerDatasetId || row?.instagramDatasetId)

    const sending = row?.liveEnabled ?? true
    const testing = Boolean(row?.crmTestCode || row?.whatsappTestCode || row?.messengerTestCode || row?.instagramTestCode)
    const steps: Step[] = [
      {
        id: 'app', fixIn: 'meta', detail: { appId: row?.appId ?? null, appName: row?.appName ?? null },
        status: appSaved && row?.appName ? 'done' : appSaved ? 'attention' : 'todo',
        problems: appSaved && !row?.appName ? ['app_unverified'] : [],
      },
      {
        id: 'token', fixIn: 'meta',
        detail: {
          type: health?.tokenType ?? null, expiresAt: health?.tokenExpiresAt ?? null, checkedAt: health?.checkedAt ?? null,
          // "Never expires" only when Meta inspected every token. A token it refused to inspect has an unknown expiry.
          expiryKnown: Boolean(health?.checkedAt && health.tokenType && health.tokenType !== 'unknown'
            && !tokenProblems.some(problem => problem.includes(':inspect:') || problem.startsWith('app:'))),
        },
        status: !health?.status ? 'todo' : health.status === 'ok' ? 'done' : 'attention',
        problems: health?.status ? tokenProblems : appSaved ? ['not_checked'] : [],
      },
      {
        id: 'whatsapp', fixIn: 'whatsapp', detail: { phoneNumberId: whatsapp?.phone_number_id ?? null, wabaId: whatsapp?.waba_id ?? null },
        status: whatsappConnected ? 'done' : whatsapp?.phone_number_id ? 'attention' : 'todo',
        problems: whatsapp?.phone_number_id && !whatsappConnected ? ['whatsapp_not_connected'] : [],
      },
      {
        id: 'webhook', fixIn: 'meta',
        detail: { url: metaWebhookUrl(request, accountId), verifyToken: row?.verifyToken ?? null, deliveries },
        status: Object.values(deliveries).some(Boolean) ? 'done' : row?.verifyToken ? 'attention' : 'todo',
        problems: row?.verifyToken && !Object.values(deliveries).some(Boolean) ? ['no_delivery'] : [],
      },
      {
        id: 'page', fixIn: 'meta', detail: { pageId: row?.pageId ?? null, ...social },
        status: pageSaved && social.messenger ? 'done' : pageSaved ? 'attention' : 'todo',
        problems: pageSaved && !social.messenger ? ['social_not_connected'] : [],
      },
      {
        id: 'conversions', fixIn: 'conversion-feedback', detail: { live: sending },
        status: datasets && sending && !testing ? 'done' : datasets ? 'attention' : 'todo',
        // A saved Test Events code keeps that channel's events out of reporting until it is removed.
        problems: datasets ? [...(sending ? [] : ['paused']), ...(testing ? ['test_code'] : [])] : [],
      },
    ]
    return Response.json({ steps }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`meta-connection:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null) as { action?: unknown } | null
    if (body?.action !== 'check_tokens') return new Response(null, { status: 400 })

    const result = await checkWorkspaceHealth(accountId)
    if (!result.ok) {
      const status = result.error === 'app_not_configured' || result.error === 'no_tokens' ? 409 : 502
      return Response.json({ error: result.error }, { status })
    }
    return Response.json({ status: result.status, problems: result.problems, tokens: result.tokens })
  } catch (error) {
    return toErrorResponse(error)
  }
}
