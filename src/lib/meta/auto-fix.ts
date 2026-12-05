import { supabaseAdmin } from '@/lib/flows/admin-client'
import { graphCall, metaCode } from './graph'
import type { WorkspaceHealth } from './health'
import { readSocialConnection, readWhatsAppToken, type StoredMetaIntegration } from './integration-store'
import { inspectToken } from './token-check'

// "Fix" in Meta settings: repairs what the workspace's own saved credentials can repair (webhook
// subscriptions and a dedicated WhatsApp token that can't reach the business account), and turns
// whatever is still broken into a prompt for a person or an agent. Never returns or logs a secret.

export type FixStepId = 'app' | 'callback' | 'whatsappToken' | 'whatsappWebhook' | 'wabaSubscription' | 'pageWebhook' | 'pageSubscription'
export type FixStep = { id: FixStepId; status: 'ok' | 'fixed' | 'failed'; code?: string }

const numericId = /^\d{1,40}$/
const messengerFields = ['messages', 'messaging_postbacks', 'messaging_referrals']

type AppSubscription = { object?: unknown; callback_url?: unknown; active?: unknown; fields?: { name?: unknown }[] }

/**
 * Calls the workspace's own callback with a random, wrong verify token, so an unreachable or protected
 * URL is caught before Meta is asked. WACRM's callback refuses a wrong token with 403; a protected
 * deployment answers 401, a wrong domain fails or answers 404. The real verify token is never sent,
 * so it can't end up in request logs.
 */
async function verifyCallback(callbackUrl: string): Promise<FixStep['status']> {
  const url = new URL(callbackUrl)
  url.search = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': crypto.randomUUID(), 'hub.challenge': '1' }).toString()
  const response = await fetch(url, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new Error('callback_unreachable') })
  if (response.status !== 403) throw new Error(`callback_http_${response.status}`)
  return 'ok'
}

const names = (fields: { name?: unknown }[] | undefined) =>
  (fields ?? []).flatMap(field => typeof field.name === 'string' ? [field.name] : [])

/** Points the app's webhook for one object at this workspace's callback, keeping the fields already subscribed. */
async function ensureAppSubscription(
  appId: string, appToken: string, subscriptions: AppSubscription[], object: string, needed: string[],
  callbackUrl: string, verifyToken: string,
): Promise<FixStep['status']> {
  const current = subscriptions.find(item => item.object === object)
  const fields = names(current?.fields)
  if (current && current.active !== false && current.callback_url === callbackUrl && needed.every(field => fields.includes(field))) {
    return 'ok'
  }
  // Meta calls the callback with the verify token before it saves the subscription.
  await graphCall(`${appId}/subscriptions`, appToken, {
    method: 'POST',
    body: new URLSearchParams({
      object, callback_url: callbackUrl, fields: [...new Set([...fields, ...needed])].join(','),
      include_values: 'true', verify_token: verifyToken,
    }),
  })
  return 'fixed'
}

async function step(id: FixStepId, run: () => Promise<FixStep['status']>): Promise<FixStep> {
  try { return { id, status: await run() } }
  catch (error) {
    const own = error instanceof Error && /^(other_app|verify_token_missing|callback_[a-z_]+\d*)$/.test(error.message)
      ? error.message : undefined
    return { id, status: 'failed', code: own ?? metaCode(error) }
  }
}

/** Throws unless the token was issued by the workspace's own app, so a subscription never goes to another app. */
async function requireOwnApp(row: { appId: string; appSecret: string }, token: string) {
  const inspected = await inspectToken(row.appId, row.appSecret, token).catch(() => null)
  if (inspected?.appId !== row.appId) throw new Error('other_app')
}

async function datasetOf(waba: string, token: string) {
  const linked = await graphCall(`${waba}/dataset`, token) as { id?: unknown; data?: { id?: unknown }[] }
  return typeof linked.id === 'string' ? linked.id : linked.data?.[0]?.id
}

export async function autoFixMeta(accountId: string, row: StoredMetaIntegration | null, callbackUrl: string): Promise<FixStep[]> {
  if (!row?.appId || !row.appSecret) return [{ id: 'app', status: 'failed', code: 'app_not_configured' }]
  const app = { appId: row.appId, appSecret: row.appSecret }
  const appToken = `${row.appId}|${row.appSecret}`
  const steps: FixStep[] = [await step('app', async () => { await graphCall(`${row.appId}?fields=id`, appToken); return 'ok' })]
  if (steps[0].status === 'failed') return steps

  const { data: config, error } = await supabaseAdmin().from('whatsapp_config').select('waba_id')
    .eq('account_id', accountId).not('waba_id', 'is', null).limit(1).maybeSingle<{ waba_id: string }>()
  if (error) throw error
  const waba = row.whatsappBusinessAccountId ?? config?.waba_id
  const connectionToken = waba && numericId.test(waba) ? await readWhatsAppToken(accountId, waba) : undefined

  // A dedicated events token that can't read the business account's dataset link, while the WhatsApp
  // connection's own token reads the saved dataset, is removed so events go out with the working token.
  if (waba && connectionToken && row.whatsappAccessToken && row.whatsappDatasetId) {
    const dedicated = row.whatsappAccessToken
    steps.push(await step('whatsappToken', async () => {
      try { await datasetOf(waba, dedicated); return 'ok' } catch (error) {
        if (await datasetOf(waba, connectionToken).catch(() => undefined) !== row.whatsappDatasetId) throw error
        const { error: clearError } = await supabaseAdmin().from('meta_lead_integrations')
          .update({ whatsapp_access_token: null, updated_at: new Date().toISOString() }).eq('account_id', accountId)
        if (clearError) throw clearError
        return 'fixed'
      }
    }))
  }

  const verifyToken = row.verifyToken
  // Meta saves a webhook subscription only after it reaches the callback, so that is checked first.
  const callback = verifyToken ? await step('callback', () => verifyCallback(callbackUrl)) : null
  if (callback) steps.push(callback)
  const reachable = callback?.status === 'ok'
  const subscriptions = reachable
    ? (await graphCall(`${row.appId}/subscriptions`, appToken).catch(() => ({ data: [] })) as { data?: AppSubscription[] }).data ?? []
    : []
  const messenger = row.pageId ? await readSocialConnection(accountId, 'messenger') : null
  const pageFields = ['leadgen', ...(messenger?.externalId === row.pageId ? messengerFields : [])]

  if (waba && numericId.test(waba)) {
    steps.push(await step('whatsappWebhook', async () => {
      if (!verifyToken) throw new Error('verify_token_missing')
      if (!reachable) throw new Error('callback_not_verified')
      return ensureAppSubscription(row.appId!, appToken, subscriptions, 'whatsapp_business_account', ['messages'], callbackUrl, verifyToken)
    }))
    if (connectionToken) {
      steps.push(await step('wabaSubscription', async () => {
        if (!verifyToken) throw new Error('verify_token_missing')
        const { data } = await graphCall(`${waba}/subscribed_apps`, connectionToken) as
          { data?: { whatsapp_business_api_data?: { id?: unknown }; override_callback_uri?: unknown }[] }
        const mine = data?.find(item => item.whatsapp_business_api_data?.id === row.appId)
        if (mine && (!mine.override_callback_uri || mine.override_callback_uri === callbackUrl)) return 'ok'
        if (!reachable) throw new Error('callback_not_verified')
        await requireOwnApp(app, connectionToken)
        // Pins this business account's deliveries to the workspace's own callback.
        await graphCall(`${waba}/subscribed_apps`, connectionToken, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ override_callback_uri: callbackUrl, verify_token: verifyToken }),
        })
        return 'fixed'
      }))
    }
  }

  if (row.pageId && row.pageAccessToken && numericId.test(row.pageId)) {
    const pageToken = row.pageAccessToken
    steps.push(await step('pageWebhook', async () => {
      if (!verifyToken) throw new Error('verify_token_missing')
      if (!reachable) throw new Error('callback_not_verified')
      return ensureAppSubscription(row.appId!, appToken, subscriptions, 'page', pageFields, callbackUrl, verifyToken)
    }))
    steps.push(await step('pageSubscription', async () => {
      const { data } = await graphCall(`${row.pageId}/subscribed_apps`, pageToken) as
        { data?: { id?: unknown; subscribed_fields?: unknown }[] }
      const mine = data?.find(item => item.id === row.appId)
      const fields = Array.isArray(mine?.subscribed_fields) ? mine.subscribed_fields.filter(item => typeof item === 'string') : []
      if (mine && pageFields.every(field => fields.includes(field))) return 'ok'
      await requireOwnApp(app, pageToken)
      await graphCall(`${row.pageId}/subscribed_apps?subscribed_fields=${[...new Set([...fields, ...pageFields])].join(',')}`,
        pageToken, { method: 'POST' })
      return 'fixed'
    }))
  }
  return steps
}

const meanings: Record<string, string> = {
  meta_error_100_33: 'the token cannot see this object: issued by another app, or the asset is not assigned to it',
  meta_error_100: 'unsupported request or object not visible to this token',
  meta_error_200: 'the token lacks the permission for this object',
  meta_error_190: 'the token is invalid or expired',
  meta_error_2200: 'Meta could not reach the callback URL to verify it',
  callback_unreachable: 'WACRM could not reach its own callback URL: wrong domain or DNS',
  callback_http: 'the callback URL did not answer like the WACRM webhook route (401 usually means Vercel Deployment Protection, 404 a wrong domain or path)',
  callback_not_verified: 'skipped because the callback URL check failed',
  meta_error_2201: 'Meta could not verify the callback URL: it was unreachable, protected, or answered with a different verify token',
  meta_error_10: 'the app lacks the permission (App Review or business verification)',
  other_app: 'the saved token was issued by a different Meta app than this workspace\'s app',
  verify_token_missing: 'the workspace has no webhook verify token yet (save the Meta app once)',
  app_not_configured: 'the App ID and App secret are not saved',
}

const explain = (code: string) => {
  const key = code.replace(/^inspect:/, '')
  const meaning = meanings[key] ?? meanings[key.replace(/_\d+$/, '')]
  return meaning ? `${code} (${meaning})` : code
}

const fine = new Set(['ok', 'missing', 'configured'])

/** A standalone troubleshooting prompt for what is still broken, or null when nothing is. Holds IDs and Meta codes only. */
export function buildFixPrompt(input: {
  accountId: string; row: StoredMetaIntegration | null; webhookUrl: string; webhookUrlSource?: string
  steps: FixStep[]; checks: Record<string, string>; health: WorkspaceHealth
}) {
  const { accountId, row, webhookUrl, webhookUrlSource, steps, checks, health } = input
  const failedSteps = steps.filter(item => item.status === 'failed')
  const failedChecks = Object.entries(checks).filter(([, value]) => !fine.has(value))
  const healthProblems = health.ok ? health.problems : [`check_tokens:${health.error}`]
  if (!failedSteps.length && !failedChecks.length && !healthProblems.length) return null

  const line = (label: string, value?: string | null) => value ? [`- ${label}: ${value}`] : []
  return [
    'Role: troubleshooting owner for this WACRM workspace\'s Meta integration (WhatsApp, Facebook Page lead forms,',
    'Conversions API). Reply in short Hinglish. Start read-only and find the root cause before changing anything.',
    '',
    'Workspace',
    ...line('Production callback URL', webhookUrl),
    ...line('Callback URL taken from', webhookUrlSource && {
      vercel_production: 'Vercel production domain (VERCEL_PROJECT_PRODUCTION_URL)',
      site_url: 'NEXT_PUBLIC_SITE_URL', request: 'the address the settings page was opened on',
    }[webhookUrlSource]),
    ...line('Workspace ID', accountId),
    ...line('Meta app ID', row?.appId),
    ...line('Facebook Page ID', row?.pageId),
    ...line('WhatsApp Business Account ID', row?.whatsappBusinessAccountId),
    ...line('WhatsApp dataset ID', row?.whatsappDatasetId),
    ...line('CRM dataset ID', row?.crmDatasetId),
    `- Saved: app secret ${row?.appSecret ? 'yes' : 'no'}, Page token ${row?.pageAccessToken ? 'yes' : 'no'}, ` +
      `dedicated WhatsApp token ${row?.whatsappAccessToken ? 'yes' : 'no'}, CRM token ${row?.crmAccessToken ? 'yes' : 'no'}, ` +
      `WhatsApp test code ${row?.whatsappTestCode ? 'yes' : 'no'}, CRM test code ${row?.crmTestCode ? 'yes' : 'no'}`,
    `- Last webhook deliveries: WhatsApp ${row?.health.whatsappWebhookAt ?? 'never'}, lead forms ${row?.health.leadsWebhookAt ?? 'never'}`,
    '',
    'What WACRM\'s Fix button already did',
    ...steps.map(item => `- ${item.id}: ${item.status}${item.code ? ` - ${explain(item.code)}` : ''}`),
    '',
    'Still failing (sanitized Meta codes)',
    ...(failedChecks.length ? failedChecks.map(([name, value]) => `- check ${name}: ${explain(value)}`) : ['- no failing connection checks']),
    ...healthProblems.map(problem => `- token health ${explain(problem)}`),
    '',
    'Rules',
    '- Never ask for, print or log tokens, app secrets or verify tokens. Report only Graph error codes and subcodes.',
    '- Do not click "Find or create WhatsApp dataset" for diagnosis: it can create a new dataset.',
    '- Never fabricate customer events, leads or purchases. Verify acceptance with Meta Test Events and WACRM\'s delivery record.',
    '- Keep every query and change scoped to this workspace ID; preserve webhook signature checks.',
    '- Before a token is revoked, verify its replacement and everything that uses it.',
    '- End with: what was fixed, what a real Meta response or delivery record verified, and what is still blocked.',
  ].join('\n')
}
