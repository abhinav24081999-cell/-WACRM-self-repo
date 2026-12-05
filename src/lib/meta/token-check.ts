import { META_GRAPH_VERSION } from '../../../supabase/functions/_shared/meta-ad-attribution'

// Reads what Meta knows about a client's token (type, expiry, permissions) with the client's own app,
// and turns it into a health state the settings checklist and the daily health check can show.

export type TokenInspection = {
  valid: boolean
  type?: string
  appId?: string
  /** null when the token never expires. */
  expiresAt: string | null
  scopes: string[]
  /** Business assets a scope is limited to, from Meta's granular scopes. A scope without targets covers every asset. */
  targets?: Record<string, string[]>
  error?: string
}

export type TokenProblem = `inspect:${string}` | `no_asset:${string}` | 'invalid' | 'expired' | 'expiring' | 'short_lived' | 'other_app' | 'quality_red' | 'no_recent_delivery' | `missing:${string}`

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
    signal: AbortSignal.timeout(10_000),
  })
  const body = await response.json().catch(() => ({})) as {
    data?: { is_valid?: unknown; type?: unknown; app_id?: unknown; expires_at?: unknown; data_access_expires_at?: unknown;
      scopes?: unknown; granular_scopes?: unknown; error?: { message?: unknown } }
    error?: { code?: unknown; error_subcode?: unknown }
  }
  if (!response.ok || body.error || !body.data) {
    const { code, error_subcode: subcode } = body.error ?? {}
    throw new Error(typeof code === 'number'
      ? `meta_error_${code}${typeof subcode === 'number' ? `_${subcode}` : ''}` : `meta_http_${response.status}`)
  }
  const data = body.data
  const expires = typeof data.expires_at === 'number' && data.expires_at > 0 ? new Date(data.expires_at * 1000).toISOString() : null
  return {
    valid: data.is_valid === true,
    type: typeof data.type === 'string' ? data.type.toLowerCase() : undefined,
    appId: typeof data.app_id === 'string' ? data.app_id : undefined,
    expiresAt: expires,
    scopes: Array.isArray(data.scopes) ? data.scopes.filter((scope): scope is string => typeof scope === 'string') : [],
    targets: Object.fromEntries((Array.isArray(data.granular_scopes) ? data.granular_scopes : []).flatMap(item => {
      const { scope, target_ids: ids } = (item ?? {}) as { scope?: unknown; target_ids?: unknown }
      return typeof scope === 'string' && Array.isArray(ids) ? [[scope, ids.filter(id => typeof id === 'string')]] : []
    })),
    error: typeof data.error?.message === 'string' ? data.error.message.slice(0, 300) : undefined,
  }
}

export function tokenHealth(
  token: TokenInspection, required: readonly string[], appId?: string, now = Date.now(), asset?: string,
): TokenHealth {
  const expiresIn = token.expiresAt ? Date.parse(token.expiresAt) - now : Infinity
  if (expiresIn <= 0) return { status: 'error', problems: ['expired'] }
  if (!token.valid) return { status: 'error', problems: ['invalid'] }
  const problems: TokenProblem[] = []
  if (appId && token.appId && token.appId !== appId) problems.push('other_app')
  if (expiresIn < 7 * dayMs) problems.push('expiring')
  // A System User token can be set to never expire; a user token from Graph API Explorer lasts hours.
  else if (token.type === 'user' && token.expiresAt) problems.push('short_lived')
  for (const scope of required) {
    if (!token.scopes.includes(scope)) problems.push(`missing:${scope}`)
    // The permission is granted, but only for other business accounts than the one this workspace uses.
    else if (asset && token.targets?.[scope] && !token.targets[scope].includes(asset)) problems.push(`no_asset:${scope}`)
  }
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
