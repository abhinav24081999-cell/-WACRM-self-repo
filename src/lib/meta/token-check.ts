import { isGraphObject, MetaGraphResponseError, readMetaGraphObject } from './graph-response'
import { META_GRAPH_VERSION } from '../../../supabase/functions/_shared/meta-ad-attribution'

// Reads what Meta knows about a client's token (type, expiry, permissions) with the client's own app,
// and turns it into a health state the settings checklist and the daily health check can show.

export type TokenInspection = {
  valid: boolean
  type?: string
  appId?: string
  pageId?: string
  dataAccessExpiresAt?: string
  /** null when the token never expires. */
  expiresAt: string | null
  scopes: string[]
  error?: string
}

export type TokenProblem = 'invalid' | 'expired' | 'expiring' | 'short_lived' | 'other_app' | 'quality_red' | 'no_recent_delivery' | `missing:${string}`

export type TokenHealth = { status: 'ok' | 'warning' | 'error'; problems: TokenProblem[] }

export const WHATSAPP_SCOPES = ['whatsapp_business_management', 'whatsapp_business_messaging']
export const PAGE_SCOPES = ['pages_show_list', 'pages_manage_metadata', 'leads_retrieval', 'pages_messaging']
export const INSTAGRAM_SCOPES = ['instagram_basic', 'instagram_manage_messages']

const dayMs = 24 * 60 * 60 * 1000

/** Throws when Meta can't be reached or refuses the app credentials themselves. */
export async function inspectToken(appId: string, appSecret: string, token: string): Promise<TokenInspection> {
  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/debug_token?input_token=${encodeURIComponent(token)}`
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${appId}|${appSecret}` },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  const body = await readMetaGraphObject(response)
  const data = body.data
  if (!isGraphObject(data) || typeof data.is_valid !== 'boolean') {
    throw new MetaGraphResponseError({ httpStatus: response.status }, true)
  }
  const timestamp = (value: unknown) => typeof value === 'number' && value > 0 &&
    value < 8_640_000_000_000 ? new Date(value * 1000).toISOString() : null
  const dataAccessExpiresAt = timestamp(data.data_access_expires_at)
  return {
    valid: data.is_valid === true,
    type: typeof data.type === 'string' ? data.type.toLowerCase() : undefined,
    appId: typeof data.app_id === 'string' ? data.app_id : undefined,
    ...(typeof data.profile_id === 'string' && { pageId: data.profile_id }),
    ...(dataAccessExpiresAt && { dataAccessExpiresAt }),
    expiresAt: timestamp(data.expires_at),
    scopes: Array.isArray(data.scopes) ? data.scopes.filter((scope): scope is string => typeof scope === 'string') : [],
    error: isGraphObject(data.error) && typeof data.error.message === 'string' ? data.error.message.slice(0, 300) : undefined,
  }
}

export function tokenHealth(token: TokenInspection, required: readonly string[], appId?: string, now = Date.now()): TokenHealth {
  const expiresIn = token.expiresAt ? Date.parse(token.expiresAt) - now : Infinity
  if (expiresIn <= 0) return { status: 'error', problems: ['expired'] }
  if (!token.valid) return { status: 'error', problems: ['invalid'] }
  const problems: TokenProblem[] = []
  if (appId && token.appId && token.appId !== appId) problems.push('other_app')
  if (expiresIn < 7 * dayMs) problems.push('expiring')
  // A System User token can be set to never expire; a user token from Graph API Explorer lasts hours.
  else if (token.type === 'user' && token.expiresAt) problems.push('short_lived')
  for (const scope of required) if (!token.scopes.includes(scope)) problems.push(`missing:${scope}`)
  return { status: problems.length ? 'warning' : 'ok', problems }
}

/** The worst of several health results, for the workspace's single health status. */
export function combineHealth(results: TokenHealth[]): TokenHealth {
  const rank = { ok: 0, warning: 1, error: 2 } as const
  return {
    status: results.reduce<TokenHealth['status']>((worst, item) => rank[item.status] > rank[worst] ? item.status : worst, 'ok'),
    problems: [...new Set(results.flatMap(item => item.problems))],
  }
}
