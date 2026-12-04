import { envConversionSettings, feedbackWorkspace, type ConversionSettings } from '@/lib/conversions/providers'
import { adsTokenFor, formConnection, formVerificationToken, metaLeadWorkspace } from './lead-ads'
import { readMetaIntegration, readWhatsAppToken, type StoredMetaIntegration } from './integration-store'

// Each workspace brings its own Meta app. The deployment-wide environment variables remain
// a fallback for the workspace they name, so existing single-workspace installs keep working.

export type FormConnection = {
  workspaceId: string
  pageId: string
  accessToken: string
  appSecret: string
  adsToken?: string
}

export async function formConnectionFor(accountId: string, stored?: StoredMetaIntegration | null): Promise<FormConnection | null> {
  const row = stored === undefined ? await readMetaIntegration(accountId) : stored
  if (row?.pageId && row.pageAccessToken && row.appSecret) {
    return {
      workspaceId: accountId, pageId: row.pageId, accessToken: row.pageAccessToken, appSecret: row.appSecret,
      adsToken: row.adsAccessToken,
    }
  }
  const env = formConnection()
  return env?.workspaceId === accountId ? env : null
}

export async function formVerifyTokenFor(accountId: string) {
  const row = await readMetaIntegration(accountId)
  return row?.verifyToken || formVerificationToken(accountId)
}

/** Ad-referred WhatsApp, Instagram and Messenger chats become leads once a workspace connects Meta. */
export async function leadCaptureEnabled(accountId: string) {
  return metaLeadWorkspace() === accountId || Boolean(await readMetaIntegration(accountId))
}

/** The workspace's own Meta app ID, or the deployment's META_APP_ID for installs that predate it. */
export async function metaAppIdFor(accountId: string) {
  const row = await readMetaIntegration(accountId)
  return row?.appId || process.env.META_APP_ID?.trim() || undefined
}

export async function adsTokenForAccount(accountId: string) {
  const row = await readMetaIntegration(accountId)
  return row?.adsAccessToken || row?.pageAccessToken || adsTokenFor(accountId)
}

const emptySettings = (): ConversionSettings => ({ meta: {}, google: false, live: false })

export async function loadConversionSettings(accountId: string): Promise<ConversionSettings> {
  const settings = feedbackWorkspace() === accountId ? envConversionSettings() : emptySettings()
  const row = await readMetaIntegration(accountId)
  if (!row) return settings

  if (row.crmDatasetId && row.crmAccessToken) {
    settings.meta.CRM = { dataset: row.crmDatasetId, token: row.crmAccessToken, testCode: row.crmTestCode }
  }
  const waba = row.whatsappBusinessAccountId
  if (waba && row.whatsappDatasetId) {
    const token = row.whatsappAccessToken || await readWhatsAppToken(accountId, waba)
    if (token) {
      settings.meta.WHATSAPP = {
        dataset: row.whatsappDatasetId, token, businessAccount: waba, testCode: row.whatsappTestCode,
      }
    }
  }
  settings.live = settings.live || row.liveEnabled
  return settings
}
