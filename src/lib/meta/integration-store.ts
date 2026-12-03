import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

const columns = 'account_id,page_id,app_secret,verify_token,page_access_token,ads_access_token,crm_dataset_id,' +
  'crm_access_token,crm_test_code,whatsapp_business_account_id,whatsapp_dataset_id,whatsapp_access_token,' +
  'whatsapp_test_code,live_enabled'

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
  liveEnabled: boolean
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
    liveEnabled: data.live_enabled,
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
