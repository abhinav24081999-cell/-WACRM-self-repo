import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { readMetaIntegration, readWhatsAppToken, saveMetaHealth } from '@/lib/meta/integration-store'
import {
  INSTAGRAM_SCOPES, PAGE_SCOPES, WHATSAPP_SCOPES, combineHealth, inspectToken, tokenHealth, type TokenHealth, type TokenInspection,
} from '@/lib/meta/token-check'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'

// The client's Meta setup as one checklist: what is done, what needs attention, and where to fix it.
// Never returns a secret.

export const maxDuration = 30

type StepStatus = 'done' | 'attention' | 'todo'
type Step = { id: string; status: StepStatus; fixIn: 'whatsapp' | 'conversion-feedback'; problems: string[]; detail?: Record<string, unknown> }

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
    const datasets = Boolean((row?.crmDatasetId && row.crmAccessToken) || row?.whatsappDatasetId)

    const steps: Step[] = [
      {
        id: 'app', fixIn: 'conversion-feedback', detail: { appId: row?.appId ?? null, appName: row?.appName ?? null },
        status: appSaved && row?.appName ? 'done' : appSaved ? 'attention' : 'todo',
        problems: appSaved && !row?.appName ? ['app_unverified'] : [],
      },
      {
        id: 'token', fixIn: 'conversion-feedback',
        detail: { type: health?.tokenType ?? null, expiresAt: health?.tokenExpiresAt ?? null, checkedAt: health?.checkedAt ?? null },
        status: !health?.status ? 'todo' : health.status === 'ok' ? 'done' : 'attention',
        problems: health?.status ? tokenProblems : appSaved ? ['not_checked'] : [],
      },
      {
        id: 'whatsapp', fixIn: 'whatsapp', detail: { phoneNumberId: whatsapp?.phone_number_id ?? null, wabaId: whatsapp?.waba_id ?? null },
        status: whatsappConnected ? 'done' : whatsapp?.phone_number_id ? 'attention' : 'todo',
        problems: whatsapp?.phone_number_id && !whatsappConnected ? ['whatsapp_not_connected'] : [],
      },
      {
        id: 'webhook', fixIn: 'conversion-feedback',
        detail: { url: `${new URL(request.url).origin}/api/meta/webhook/${accountId}`, verifyToken: row?.verifyToken ?? null, deliveries },
        status: Object.values(deliveries).some(Boolean) ? 'done' : row?.verifyToken ? 'attention' : 'todo',
        problems: row?.verifyToken && !Object.values(deliveries).some(Boolean) ? ['no_delivery'] : [],
      },
      {
        id: 'page', fixIn: 'conversion-feedback', detail: { pageId: row?.pageId ?? null, ...social },
        status: pageSaved && social.messenger ? 'done' : pageSaved ? 'attention' : 'todo',
        problems: pageSaved && !social.messenger ? ['social_not_connected'] : [],
      },
      {
        id: 'conversions', fixIn: 'conversion-feedback', detail: { live: row?.liveEnabled ?? false },
        status: datasets && row?.liveEnabled ? 'done' : datasets ? 'attention' : 'todo',
        problems: datasets && !row?.liveEnabled ? ['test_mode'] : [],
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
    const limit = checkRateLimit(`meta-connection:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null) as { action?: unknown } | null
    if (body?.action !== 'check_tokens') return new Response(null, { status: 400 })

    const row = await readMetaIntegration(accountId)
    if (!row?.appId || !row.appSecret) return Response.json({ error: 'app_not_configured' }, { status: 409 })
    const [whatsapp, social] = await Promise.all([whatsappConfig(accountId), socialLabels(accountId)])
    const whatsappToken = row.whatsappAccessToken
      || (whatsapp?.waba_id ? await readWhatsAppToken(accountId, whatsapp.waba_id) : undefined)

    const checks: { name: 'whatsapp' | 'page'; token?: string; required: string[] }[] = [
      { name: 'whatsapp', token: whatsappToken, required: WHATSAPP_SCOPES },
      { name: 'page', token: row.pageAccessToken, required: social.instagram ? [...PAGE_SCOPES, ...INSTAGRAM_SCOPES] : PAGE_SCOPES },
    ]
    const results: Record<string, { health: TokenHealth; type?: string; expiresAt: string | null }> = {}
    const inspected: TokenInspection[] = []
    for (const check of checks) {
      if (!check.token) continue
      try {
        const token = await inspectToken(row.appId, row.appSecret, check.token)
        inspected.push(token)
        results[check.name] = { health: tokenHealth(token, check.required, row.appId), type: token.type, expiresAt: token.expiresAt }
      } catch (error) {
        const code = error instanceof Error ? error.message : 'meta_unreachable'
        // Meta refusing the app credentials themselves (190/101) is a problem with the saved app, not the token.
        return Response.json({ error: code.startsWith('meta_') ? code : 'meta_unreachable' }, { status: 502 })
      }
    }
    if (!inspected.length) return Response.json({ error: 'no_tokens' }, { status: 409 })

    const combined = combineHealth(Object.values(results).map(item => item.health))
    const expiries = inspected.map(token => token.expiresAt).filter((value): value is string => Boolean(value)).sort()
    await saveMetaHealth(accountId, {
      tokenType: results.whatsapp?.type ?? results.page?.type,
      tokenExpiresAt: expiries[0] ?? null,
      tokenScopes: [...new Set(inspected.flatMap(token => token.scopes))],
      status: combined.status,
      error: Object.entries(results).flatMap(([name, item]) => item.health.problems.map(problem => `${name}:${problem}`)).join(',') || null,
    })
    return Response.json({ status: combined.status, tokens: results })
  } catch (error) {
    return toErrorResponse(error)
  }
}
