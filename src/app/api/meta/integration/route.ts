import { randomBytes } from 'node:crypto'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { readMetaIntegration, readWhatsAppToken } from '@/lib/meta/integration-store'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { META_GRAPH_VERSION } from '../../../../../supabase/functions/_shared/meta-ad-attribution'

// Each workspace connects its own Meta app here. Secrets are write-only: the page shows whether
// one is saved, never its value.

export const maxDuration = 30
const numericId = /^\d{1,40}$/
const secret = /^[\w|.-]{16,1024}$/
const testCode = /^[\w-]{1,64}$/
const graph = `https://graph.facebook.com/${META_GRAPH_VERSION}`

type Patch = Record<string, string | boolean | null>

async function readJson(request: Request) {
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return undefined
  const raw = await readCappedBody(request, 16_384)
  if (raw === null) return undefined
  try { return JSON.parse(raw) as Record<string, unknown> } catch { return undefined }
}

async function graphCall(path: string, token: string, init?: RequestInit) {
  const response = await fetch(`${graph}/${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...init?.headers }, signal: AbortSignal.timeout(10_000),
  })
  const body = await response.json().catch(() => ({})) as { error?: { message?: string; code?: number } } & Record<string, unknown>
  if (!response.ok || body.error) {
    throw new MetaError(body.error?.code ? `meta_error_${body.error.code}` : `meta_http_${response.status}`, body.error?.message)
  }
  return body
}

class MetaError extends Error {
  constructor(readonly code: string, readonly detail?: string) { super(code) }
}

function metaFailure(error: unknown) {
  if (error instanceof MetaError) return Response.json({ error: error.code, detail: error.detail?.slice(0, 300) }, { status: 502 })
  return Response.json({ error: 'meta_unreachable' }, { status: 502 })
}

/** Creates the recommended rules once the matching destination exists. Rules the workspace already has are kept. */
async function ensureDefaultRules(accountId: string, forms: boolean, whatsapp: boolean, live: boolean) {
  const rows = [
    ...(forms ? [
      { source: 'meta_instant_form', stage: 'qualified', destination: 'Qualified Lead' },
      { source: 'meta_instant_form', stage: 'converted', destination: 'Converted' },
    ] : []),
    ...(whatsapp ? [
      { source: 'whatsapp', stage: 'qualified', destination: 'QualifiedLead' },
      { source: 'whatsapp', stage: 'converted', destination: 'Purchase' },
    ] : []),
  ].map(rule => ({ ...rule, account_id: accountId, delivery: 'automatic', test_mode: !live }))
  if (!rows.length) return
  const { error } = await supabaseAdmin().from('conversion_feedback_rules')
    .upsert(rows, { onConflict: 'account_id,source,stage', ignoreDuplicates: true })
  if (error) throw error
}

async function save(accountId: string, patch: Patch) {
  const { error } = await supabaseAdmin().from('meta_lead_integrations')
    .upsert({ account_id: accountId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
  if (error) throw error
}

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const row = await readMetaIntegration(accountId)
    const { data: whatsapp } = await supabaseAdmin().from('whatsapp_config').select('waba_id')
      .eq('account_id', accountId).not('waba_id', 'is', null).limit(1).maybeSingle<{ waba_id: string }>()
    const { data: social } = await supabaseAdmin().from('social_connections').select('channel, label')
      .eq('account_id', accountId).returns<{ channel: 'instagram' | 'messenger'; label: string }[]>()
    return Response.json({
      webhookUrl: `${new URL(request.url).origin}/api/meta/webhook/${accountId}`,
      verifyToken: row?.verifyToken ?? null,
      appId: row?.appId ?? null,
      appName: row?.appName ?? null,
      health: row?.health ?? { tokenScopes: [] },
      pageId: row?.pageId ?? null,
      crmDatasetId: row?.crmDatasetId ?? null,
      crmTestCode: row?.crmTestCode ?? null,
      whatsappBusinessAccountId: row?.whatsappBusinessAccountId ?? whatsapp?.waba_id ?? null,
      whatsappDatasetId: row?.whatsappDatasetId ?? null,
      whatsappTestCode: row?.whatsappTestCode ?? null,
      liveEnabled: row?.liveEnabled ?? false,
      social: {
        messenger: social?.find(item => item.channel === 'messenger')?.label ?? null,
        instagram: social?.find(item => item.channel === 'instagram')?.label ?? null,
      },
      saved: {
        appSecret: Boolean(row?.appSecret), pageAccessToken: Boolean(row?.pageAccessToken),
        adsAccessToken: Boolean(row?.adsAccessToken), crmAccessToken: Boolean(row?.crmAccessToken),
        whatsappAccessToken: Boolean(row?.whatsappAccessToken),
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`meta-integration:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await readJson(request)
    if (!body) return new Response(null, { status: 400 })

    const patch: Patch = {}
    // Empty strings clear plain fields. Secrets are only replaced when a new value is typed.
    for (const [key, column, pattern] of [
      ['appId', 'app_id', numericId], ['pageId', 'page_id', numericId], ['crmDatasetId', 'crm_dataset_id', numericId],
      ['crmTestCode', 'crm_test_code', testCode], ['whatsappTestCode', 'whatsapp_test_code', testCode],
    ] as const) {
      const value = body[key]
      if (value === undefined) continue
      if (typeof value !== 'string') return new Response(null, { status: 400 })
      const trimmed = value.trim()
      if (trimmed && !pattern.test(trimmed)) return Response.json({ error: 'invalid_field', field: key }, { status: 400 })
      patch[column] = trimmed || null
    }
    for (const [key, column] of [
      ['appSecret', 'app_secret'], ['pageAccessToken', 'page_access_token'], ['adsAccessToken', 'ads_access_token'],
      ['crmAccessToken', 'crm_access_token'], ['whatsappAccessToken', 'whatsapp_access_token'],
    ] as const) {
      const value = body[key]
      if (value === undefined || value === '') continue
      if (value === null) { patch[column] = null; continue }
      if (typeof value !== 'string' || !secret.test(value.trim())) return Response.json({ error: 'invalid_field', field: key }, { status: 400 })
      patch[column] = encrypt(value.trim())
    }
    // A different app has a different name. The next check reads it again.
    if ('app_id' in patch) patch.app_name = null
    if (body.liveEnabled !== undefined) {
      if (typeof body.liveEnabled !== 'boolean') return new Response(null, { status: 400 })
      patch.live_enabled = body.liveEnabled
    }

    const current = await readMetaIntegration(accountId)
    if (!current?.verifyToken) patch.verify_token = encrypt(randomBytes(24).toString('base64url'))
    try {
      await save(accountId, patch)
    } catch (error) {
      // A Page or a Meta app serves only one workspace.
      const { code, message } = error as { code?: string; message?: string }
      if (code === '23505') {
        return Response.json({ error: message?.includes('app_idx') ? 'app_in_use' : 'page_in_use' }, { status: 409 })
      }
      throw error
    }
    const saved = await readMetaIntegration(accountId)
    await ensureDefaultRules(accountId, Boolean(saved?.crmDatasetId && saved.crmAccessToken), false, Boolean(saved?.liveEnabled))
    return new Response(null, { status: 204 })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = await checkRateLimit(`meta-integration:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await readJson(request)
    const row = await readMetaIntegration(accountId)

    if (body?.action === 'subscribe_page') {
      // Without this subscription Meta never delivers the Page's leadgen webhooks to the app.
      if (!row?.pageId || !row.pageAccessToken) return Response.json({ error: 'page_not_configured' }, { status: 409 })
      try {
        await graphCall(`${row.pageId}/subscribed_apps?subscribed_fields=leadgen`, row.pageAccessToken, { method: 'POST' })
        const page = await graphCall(`${row.pageId}?fields=id,name`, row.pageAccessToken)
        return Response.json({ subscribed: true, pageName: typeof page.name === 'string' ? page.name : null })
      } catch (error) { return metaFailure(error) }
    }

    if (body?.action === 'connect_social') {
      // The saved Page token connects Messenger and the Instagram account linked to the Page, and one Page
      // subscription carries both kinds of messages and the Instant Form leads.
      if (!row?.pageId || !row.pageAccessToken) return Response.json({ error: 'page_not_configured' }, { status: 409 })
      if (!row.appSecret) return Response.json({ error: 'app_not_configured' }, { status: 409 })
      let page: Record<string, unknown>
      try {
        page = await graphCall(`${row.pageId}?fields=id,name,instagram_business_account{id,username}`, row.pageAccessToken)
        await graphCall(`${row.pageId}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,messaging_referrals,leadgen`,
          row.pageAccessToken, { method: 'POST' })
      } catch (error) { return metaFailure(error) }
      if (page.id !== row.pageId) return Response.json({ error: 'page_mismatch' }, { status: 502 })
      const linked = page.instagram_business_account as { id?: unknown; username?: unknown } | undefined
      const instagramId = typeof linked?.id === 'string' && numericId.test(linked.id) ? linked.id : null
      const pageName = typeof page.name === 'string' && page.name.trim() ? page.name.trim().slice(0, 200) : `Page ${row.pageId}`
      const username = typeof linked?.username === 'string' && /^[\w.]{1,30}$/.test(linked.username) ? `@${linked.username}` : null
      const now = new Date().toISOString()
      const token = encrypt(row.pageAccessToken)
      const rows = [
        { account_id: accountId, channel: 'messenger', external_id: row.pageId, page_id: row.pageId, label: pageName, access_token: token, updated_at: now },
        ...(instagramId ? [{
          account_id: accountId, channel: 'instagram', external_id: instagramId, page_id: row.pageId,
          label: username ?? `Instagram ${instagramId}`, access_token: token, updated_at: now,
        }] : []),
      ]
      const db = supabaseAdmin()
      const { error } = await db.from('social_connections').upsert(rows, { onConflict: 'account_id,channel' })
      if (error) {
        if (error.code === '23505') return Response.json({ error: 'social_in_use' }, { status: 409 })
        throw error
      }
      if (!instagramId) {
        const { error: removeError } = await db.from('social_connections').delete().eq('account_id', accountId).eq('channel', 'instagram')
        if (removeError) throw removeError
      }
      return Response.json({ messenger: pageName, instagram: instagramId ? username ?? instagramId : null })
    }

    if (body?.action === 'check') {
      const result: Record<string, string> = {}
      // The app ID and secret are checked together: only the matching secret makes a valid app token.
      if (!row?.appId || !row.appSecret) result.app = 'missing'
      else {
        try {
          const app = await graphCall(`${row.appId}?fields=id,name`, `${row.appId}|${row.appSecret}`)
          if (app.id !== row.appId) result.app = 'app_mismatch'
          else {
            result.app = 'ok'
            const name = typeof app.name === 'string' ? app.name.slice(0, 200) : null
            if (name !== (row.appName ?? null)) await save(accountId, { app_name: name })
          }
        } catch (error) { result.app = error instanceof MetaError ? error.code : 'meta_unreachable' }
      }
      const probe = async (name: string, path: string, token?: string) => {
        if (!token) { result[name] = 'missing'; return }
        try { await graphCall(path, token); result[name] = 'ok' }
        catch (error) { result[name] = error instanceof MetaError ? error.code : 'meta_unreachable' }
      }
      await Promise.all([
        probe('page', `${row?.pageId}?fields=id`, row?.pageId ? row.pageAccessToken : undefined),
        probe('crmDataset', `${row?.crmDatasetId}?fields=id`, row?.crmDatasetId ? row.crmAccessToken : undefined),
        probe('whatsappDataset', `${row?.whatsappDatasetId}?fields=id`, row?.whatsappDatasetId
          ? row.whatsappAccessToken || await readWhatsAppToken(accountId, row.whatsappBusinessAccountId ?? '') : undefined),
      ])
      return Response.json(result)
    }

    if (body?.action === 'whatsapp_dataset') {
      // Click-to-WhatsApp events go to the dataset of the WhatsApp Business Account the chat arrived on.
      const { data: config, error } = await supabaseAdmin().from('whatsapp_config').select('waba_id')
        .eq('account_id', accountId).not('waba_id', 'is', null).limit(1).maybeSingle<{ waba_id: string }>()
      if (error) throw error
      const waba = config?.waba_id
      if (!waba || !numericId.test(waba)) return Response.json({ error: 'whatsapp_not_connected' }, { status: 409 })
      const token = row?.whatsappAccessToken || await readWhatsAppToken(accountId, waba)
      if (!token) return Response.json({ error: 'whatsapp_not_connected' }, { status: 409 })
      try {
        // A business account without a dataset can answer the read with an error, so creating one is the fallback.
        const existing = await graphCall(`${waba}/dataset`, token).catch(() => ({})) as { id?: unknown; data?: { id?: unknown }[] }
        let dataset = typeof existing.id === 'string' ? existing.id
          : typeof existing.data?.[0]?.id === 'string' ? existing.data[0].id : undefined
        if (!dataset) {
          const created = await graphCall(`${waba}/dataset`, token, { method: 'POST' })
          dataset = typeof created.id === 'string' ? created.id : undefined
        }
        if (!dataset || !numericId.test(dataset)) return Response.json({ error: 'meta_dataset_missing' }, { status: 502 })
        await save(accountId, {
          whatsapp_business_account_id: waba, whatsapp_dataset_id: dataset,
          ...(!row?.verifyToken && { verify_token: encrypt(randomBytes(24).toString('base64url')) }),
        })
        await ensureDefaultRules(accountId, false, true, Boolean(row?.liveEnabled))
        return Response.json({ whatsappBusinessAccountId: waba, whatsappDatasetId: dataset })
      } catch (error) { return metaFailure(error) }
    }

    return new Response(null, { status: 400 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
