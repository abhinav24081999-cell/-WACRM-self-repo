// The callback URL Meta is told to use. It must be the stable production address: a per-deployment
// Vercel URL (wacrm-abc123-team.vercel.app) is usually behind Deployment Protection, so Meta can't
// verify it, and it stops tracking production after the next deploy.

// Hosts reserved for documentation and testing (RFC 2606/6761). A value like https://crm.example.com
// copied from the docs is a placeholder, never a real address.
const placeholder = /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i

function host(value: string | undefined) {
  const raw = value?.trim()
  if (!raw) return undefined
  try {
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`)
    return placeholder.test(url.hostname) ? undefined : url.origin
  } catch { return undefined }
}

export type WebhookUrlSource = 'vercel_production' | 'site_url' | 'request'

export function metaWebhookTarget(request: Request, accountId: string): { url: string; source: WebhookUrlSource } {
  // Vercel's production domain is where this deployment is actually served, custom domain included.
  const vercel = host(process.env.VERCEL_PROJECT_PRODUCTION_URL)
  const site = host(process.env.NEXT_PUBLIC_SITE_URL)
  const [origin, source]: [string, WebhookUrlSource] = vercel ? [vercel, 'vercel_production']
    : site ? [site, 'site_url'] : [new URL(request.url).origin, 'request']
  return { url: `${origin}/api/meta/webhook/${accountId}`, source }
}

export const metaWebhookUrl = (request: Request, accountId: string) => metaWebhookTarget(request, accountId).url
