// The callback URL Meta is told to use. It must be the stable production address: a per-deployment
// Vercel URL (wacrm-abc123-team.vercel.app) is usually behind Deployment Protection, so Meta can't
// verify it, and it stops tracking production after the next deploy.
export function metaWebhookUrl(request: Request, accountId: string) {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const origin = explicit || (production ? `https://${production}` : new URL(request.url).origin)
  return `${origin}/api/meta/webhook/${accountId}`
}
