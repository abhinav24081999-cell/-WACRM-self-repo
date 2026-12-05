import { META_GRAPH_VERSION } from '../../../supabase/functions/_shared/meta-ad-attribution'

const graph = `https://graph.facebook.com/${META_GRAPH_VERSION}`

/** A Graph error, named only by Meta's numeric code and subcode so nothing the request carried is echoed. */
export class MetaError extends Error {
  constructor(readonly code: string, readonly detail?: string) { super(code) }
}

export async function graphCall(path: string, token: string, init?: RequestInit) {
  const response = await fetch(`${graph}/${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...init?.headers }, signal: AbortSignal.timeout(10_000),
  })
  const body = await response.json().catch(() => ({})) as
    { error?: { message?: string; code?: number; error_subcode?: number } } & Record<string, unknown>
  if (!response.ok || body.error) {
    const { code, error_subcode: subcode } = body.error ?? {}
    const name = typeof code === 'number' ? `meta_error_${code}${typeof subcode === 'number' ? `_${subcode}` : ''}` : `meta_http_${response.status}`
    throw new MetaError(name, body.error?.message)
  }
  return body
}

export const metaCode = (error: unknown) => error instanceof MetaError ? error.code : 'meta_unreachable'
