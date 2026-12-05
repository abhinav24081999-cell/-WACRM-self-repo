import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getPhoneNumberHealth, MetaApiError } from '@/lib/whatsapp/meta-api'
import { parseQualityRating } from '@/lib/whatsapp/phone-health'
import { readMetaIntegration, readWhatsAppToken, saveMetaHealth } from './integration-store'
import {
  INSTAGRAM_SCOPES, PAGE_SCOPES, WHATSAPP_SCOPES, combineHealth, inspectToken, tokenHealth, type TokenHealth, type TokenInspection,
} from './token-check'

// One health check of a workspace's own Meta connection: its tokens, its WhatsApp number's quality, and
// whether Meta still delivers its webhooks. "Check tokens" in settings and the daily cron both run it.

const silentWindowMs = 7 * 24 * 60 * 60 * 1000

/** expiresAt is null both for a token that never expires and for one Meta could not inspect; expiryKnown tells them apart. */
export type TokenDetail = { health: TokenHealth; type?: string; appId?: string; expiresAt: string | null; expiryKnown: boolean }
export type WorkspaceHealth =
  | { ok: true; status: TokenHealth['status']; problems: string[]; tokens: Record<string, TokenDetail> }
  | { ok: false; error: string }

async function whatsappConfig(accountId: string) {
  const { data, error } = await supabaseAdmin().from('whatsapp_config').select('phone_number_id, waba_id, status')
    .eq('account_id', accountId).limit(1).maybeSingle<{ phone_number_id: string | null; waba_id: string | null; status: string | null }>()
  if (error) throw error
  return data
}

async function instagramConnected(accountId: string) {
  const { data, error } = await supabaseAdmin().from('social_connections').select('channel')
    .eq('account_id', accountId).eq('channel', 'instagram').maybeSingle()
  if (error) throw error
  return Boolean(data)
}

/** Replies went out on WhatsApp recently, so Meta should have sent at least their status updates. */
async function repliedSince(accountId: string, since: string) {
  const { count, error } = await supabaseAdmin().from('conversations').select('id', { count: 'exact', head: true })
    .eq('account_id', accountId).eq('channel', 'whatsapp').gte('last_reply_at', since)
  if (error) throw error
  return (count ?? 0) > 0
}

export async function checkWorkspaceHealth(accountId: string, now = Date.now()): Promise<WorkspaceHealth> {
  const row = await readMetaIntegration(accountId)
  if (!row?.appId || !row.appSecret) return { ok: false, error: 'app_not_configured' }
  const [whatsapp, instagram] = await Promise.all([whatsappConfig(accountId), instagramConnected(accountId)])
  const whatsappToken = row.whatsappAccessToken
    || (whatsapp?.waba_id ? await readWhatsAppToken(accountId, whatsapp.waba_id) : undefined)

  const checks = [
    // Meta accepts Click-to-WhatsApp conversion events only with the manage-events permission.
    { name: 'whatsapp', token: whatsappToken, asset: whatsapp?.waba_id ?? row.whatsappBusinessAccountId, required: [
      ...WHATSAPP_SCOPES, ...(row.whatsappDatasetId ? ['whatsapp_business_manage_events'] : []),
    ] },
    {
      name: 'page', token: row.pageAccessToken, required: [
        ...PAGE_SCOPES, ...(instagram ? INSTAGRAM_SCOPES : []),
        // Instagram and Messenger conversion events need these on the Page token.
        ...(row.messengerDatasetId ? ['page_events'] : []), ...(row.instagramDatasetId ? ['instagram_manage_events'] : []),
      ],
    },
  ]
  const tokens: Record<string, TokenDetail> = {}
  const inspected: TokenInspection[] = []
  let attempted = 0
  for (const check of checks) {
    if (!check.token) continue
    attempted++
    try {
      const token = await inspectToken(row.appId, row.appSecret, check.token)
      inspected.push(token)
      tokens[check.name] = {
        health: tokenHealth(token, check.required, row.appId, now, check.asset ?? undefined),
        type: token.type, appId: token.appId, expiresAt: token.expiresAt, expiryKnown: true,
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : 'meta_unreachable'
      // An outage or timeout says nothing about the workspace, so nothing is saved.
      if (!code.startsWith('meta_error_')) return { ok: false, error: 'meta_unreachable' }
      // Meta refusing to inspect one token says nothing about the others, or about the app itself:
      // "Check connection" verifies the App ID and secret separately.
      tokens[check.name] = { health: { status: 'error', problems: [`inspect:${code}`] }, expiresAt: null, expiryKnown: false }
    }
  }
  if (!attempted) return { ok: false, error: 'no_tokens' }

  const extra: TokenHealth[] = []
  const connected = whatsapp?.status === 'connected' && whatsapp.phone_number_id && whatsappToken
  if (connected && tokens.whatsapp?.health.status !== 'error') {
    try {
      const phone = await getPhoneNumberHealth({ phoneNumberId: whatsapp.phone_number_id!, accessToken: whatsappToken })
      if (parseQualityRating(phone.quality_rating) === 'RED') extra.push({ status: 'warning', problems: ['quality_red'] })
    } catch (error) {
      if (error instanceof MetaApiError && error.code === 190) extra.push({ status: 'error', problems: ['invalid'] })
    }
  }
  const quality = combineHealth(extra)
  if (extra.length) {
    tokens.whatsapp = tokens.whatsapp
      ? { ...tokens.whatsapp, health: combineHealth([tokens.whatsapp.health, quality]) }
      : { health: quality, expiresAt: null, expiryKnown: false }
  }

  const since = new Date(now - silentWindowMs).toISOString()
  const lastDelivery = row.health.whatsappWebhookAt
  if (connected && (!lastDelivery || lastDelivery < since) && await repliedSince(accountId, since)) {
    tokens.webhook = { health: { status: 'warning', problems: ['no_recent_delivery'] }, expiresAt: null, expiryKnown: false }
  }

  const combined = combineHealth(Object.values(tokens).map(item => item.health))
  const problems = Object.entries(tokens).flatMap(([name, item]) => item.health.problems.map(problem => `${name}:${problem}`))
  const expiries = inspected.map(token => token.expiresAt).filter((value): value is string => Boolean(value)).sort()
  await saveMetaHealth(accountId, {
    tokenType: tokens.whatsapp?.type ?? tokens.page?.type,
    tokenExpiresAt: expiries[0] ?? null,
    tokenScopes: [...new Set(inspected.flatMap(token => token.scopes))],
    status: combined.status,
    error: problems.join(',') || null,
  })
  return { ok: true, status: combined.status, problems, tokens }
}
