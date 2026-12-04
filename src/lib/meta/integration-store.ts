import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

const columns = 'account_id,page_id,app_secret,verify_token,page_access_token,ads_access_token,crm_dataset_id,' +
  'crm_access_token,crm_test_code,whatsapp_business_account_id,whatsapp_dataset_id,whatsapp_access_token,' +
  'whatsapp_test_code,live_enabled,app_id,app_name,token_type,token_expires_at,token_scopes,health_status,' +
  'health_error,health_checked_at,whatsapp_webhook_at,social_webhook_at,leads_webhook_at,messenger_dataset_id,' +
  'messenger_test_code,instagram_dataset_id,instagram_test_code'

type Row = {
  account_id: string
  page_id: string | null
  app_secret: string | null
  verify_token: string | null
  page_access_token: string | null
  ads_access_token: string | null
  crm_dataset_id: string | null
  crm_access_token: string | null
  crm_test_code: string | null
  whatsapp_business_account_id: string | null
  whatsapp_dataset_id: string | null
  whatsapp_access_token: string | null
  whatsapp_test_code: string | null
  live_enabled: boolean
  app_id: string | null
  app_name: string | null
  token_type: string | null
  token_expires_at: string | null
  token_scopes: string[] | null
  health_status: 'ok' | 'warning' | 'error' | null
  health_error: string | null
  health_checked_at: string | null
  whatsapp_webhook_at: string | null
  social_webhook_at: string | null
  leads_webhook_at: string | null
  messenger_dataset_id: string | null
  messenger_test_code: string | null
  instagram_dataset_id: string | null
  instagram_test_code: string | null
}

/** Health of the workspace's Meta access, without any secret. */
export type MetaAppHealth = {
  tokenType?: string
  tokenExpiresAt?: string
  tokenScopes: string[]
  status?: 'ok' | 'warning' | 'error'
  error?: string
  checkedAt?: string
  whatsappWebhookAt?: string
  socialWebhookAt?: string
  leadsWebhookAt?: string
}

/** A workspace's own Meta app, with secrets decrypted. */
export type StoredMetaIntegration = {
  accountId: string
  pageId?: string
  appSecret?: string
  verifyToken?: string
  pageAccessToken?: string
  adsAccessToken?: string
  crmDatasetId?: string
  crmAccessToken?: string
  crmTestCode?: string
  whatsappBusinessAccountId?: string
  whatsappDatasetId?: string
  whatsappAccessToken?: string
  whatsappTestCode?: string
  messengerDatasetId?: string
  messengerTestCode?: string
  instagramDatasetId?: string
  instagramTestCode?: string
  liveEnabled: boolean
  appId?: string
  appName?: string
  health: MetaAppHealth
}

function open(value: string | null, accountId: string) {
  if (!value) return undefined
  try {
    return decrypt(value)
  } catch {
    // A rotated ENCRYPTION_KEY makes the secret unusable. Treat it as missing so the
    // settings page asks for it again instead of every webhook failing.
    console.error(`[meta] A stored Meta secret for workspace ${accountId} could not be decrypted`)
    return undefined
  }
}

export async function readMetaIntegration(accountId: string): Promise<StoredMetaIntegration | null> {
  if (!uuid.test(accountId)) return null
  const { data, error } = await supabaseAdmin().from('meta_lead_integrations').select(columns)
    .eq('account_id', accountId).maybeSingle<Row>()
  if (error) throw error
  if (!data) return null
  return {
    accountId: data.account_id,
    pageId: data.page_id ?? undefined,
    appSecret: open(data.app_secret, accountId),
    verifyToken: open(data.verify_token, accountId),
    pageAccessToken: open(data.page_access_token, accountId),
    adsAccessToken: open(data.ads_access_token, accountId),
    crmDatasetId: data.crm_dataset_id ?? undefined,
    crmAccessToken: open(data.crm_access_token, accountId),
    crmTestCode: data.crm_test_code ?? undefined,
    whatsappBusinessAccountId: data.whatsapp_business_account_id ?? undefined,
    whatsappDatasetId: data.whatsapp_dataset_id ?? undefined,
    whatsappAccessToken: open(data.whatsapp_access_token, accountId),
    whatsappTestCode: data.whatsapp_test_code ?? undefined,
    messengerDatasetId: data.messenger_dataset_id ?? undefined,
    messengerTestCode: data.messenger_test_code ?? undefined,
    instagramDatasetId: data.instagram_dataset_id ?? undefined,
    instagramTestCode: data.instagram_test_code ?? undefined,
    liveEnabled: data.live_enabled,
    appId: data.app_id ?? undefined,
    appName: data.app_name ?? undefined,
    health: {
      tokenType: data.token_type ?? undefined,
      tokenExpiresAt: data.token_expires_at ?? undefined,
      tokenScopes: data.token_scopes ?? [],
      status: data.health_status ?? undefined,
      error: data.health_error ?? undefined,
      checkedAt: data.health_checked_at ?? undefined,
      whatsappWebhookAt: data.whatsapp_webhook_at ?? undefined,
      socialWebhookAt: data.social_webhook_at ?? undefined,
      leadsWebhookAt: data.leads_webhook_at ?? undefined,
    },
  }
}

/** The access token of the workspace's WhatsApp connection for one business account. */
export async function readWhatsAppToken(accountId: string, wabaId: string) {
  const { data, error } = await supabaseAdmin().from('whatsapp_config').select('access_token')
    .eq('account_id', accountId).eq('waba_id', wabaId).limit(1).maybeSingle<{ access_token: string }>()
  if (error) throw error
  return data ? open(data.access_token, accountId) : undefined
}

/** Workspaces that connected their own Meta app. */
export async function listMetaIntegrationAccounts() {
  const { data, error } = await supabaseAdmin().from('meta_lead_integrations').select('account_id')
    .returns<{ account_id: string }[]>()
  if (error) throw error
  return (data ?? []).map(row => row.account_id)
}

export type WebhookKind = 'whatsapp' | 'social' | 'leads'

/** Records that a verified webhook of this kind arrived. Writes at most once a minute per kind. */
export async function markWebhookReceived(accountId: string, kind: WebhookKind) {
  const column = `${kind}_webhook_at`
  const now = new Date()
  const { error } = await supabaseAdmin().from('meta_lead_integrations').update({ [column]: now.toISOString() })
    .eq('account_id', accountId)
    .or(`${column}.is.null,${column}.lt.${new Date(now.getTime() - 60_000).toISOString()}`)
  if (error) throw error
}

/** The WhatsApp phone numbers and business accounts a workspace has connected. */
export async function readWhatsAppAssets(accountId: string) {
  const { data, error } = await supabaseAdmin().from('whatsapp_config').select('phone_number_id,waba_id')
    .eq('account_id', accountId).returns<{ phone_number_id: string | null; waba_id: string | null }[]>()
  if (error) throw error
  return {
    phoneNumberIds: new Set((data ?? []).flatMap(row => row.phone_number_id ? [row.phone_number_id] : [])),
    wabaIds: new Set((data ?? []).flatMap(row => row.waba_id ? [row.waba_id] : [])),
  }
}

/** A Page (Messenger) or Instagram account a workspace connected, with its Page token decrypted. */
export type StoredSocialConnection = {
  channel: 'instagram' | 'messenger'
  externalId: string
  pageId: string
  label: string
  accessToken: string
}

export async function readSocialConnection(accountId: string, channel: StoredSocialConnection['channel']) {
  if (!uuid.test(accountId)) return null
  const { data, error } = await supabaseAdmin().from('social_connections')
    .select('channel,external_id,page_id,label,access_token').eq('account_id', accountId).eq('channel', channel)
    .maybeSingle<{ channel: StoredSocialConnection['channel']; external_id: string; page_id: string; label: string; access_token: string }>()
  if (error) throw error
  const accessToken = data ? open(data.access_token, accountId) : undefined
  if (!data || !accessToken) return null
  return { channel: data.channel, externalId: data.external_id, pageId: data.page_id, label: data.label, accessToken }
}

/** Saves the result of a token check on the workspace's Meta app record. */
export async function saveMetaHealth(accountId: string, health: {
  tokenType?: string; tokenExpiresAt: string | null; tokenScopes: string[]; status: 'ok' | 'warning' | 'error'; error: string | null
}) {
  const tokenType = ['system_user', 'user', 'page', 'app'].includes(health.tokenType ?? '') ? health.tokenType : 'unknown'
  const { error } = await supabaseAdmin().from('meta_lead_integrations').update({
    token_type: tokenType,
    token_expires_at: health.tokenExpiresAt,
    token_scopes: health.tokenScopes.slice(0, 100),
    health_status: health.status,
    health_error: health.error?.slice(0, 500) ?? null,
    health_checked_at: new Date().toISOString(),
  }).eq('account_id', accountId)
  if (error) throw error
}

/** Workspaces with their own Meta app, the longest since their last health check first. */
export async function listWorkspacesDueForHealthCheck(limit = 200) {
  const { data, error } = await supabaseAdmin().from('meta_lead_integrations').select('account_id')
    .not('app_id', 'is', null).not('app_secret', 'is', null)
    .order('health_checked_at', { ascending: true, nullsFirst: true }).limit(limit)
    .returns<{ account_id: string }[]>()
  if (error) throw error
  return (data ?? []).map(row => row.account_id)
}
