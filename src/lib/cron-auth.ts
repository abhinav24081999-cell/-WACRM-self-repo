import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'

/**
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`; an external pinger can send `x-cron-secret`
 * with AUTOMATION_CRON_SECRET. Returns the response to send when the request is not allowed.
 */
export function rejectCronRequest(request: Request): Response | null {
  const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  const legacy = request.headers.get('x-cron-secret')
  const cronSecret = process.env.CRON_SECRET
  const automationSecret = process.env.AUTOMATION_CRON_SECRET
  if (!cronSecret && !automationSecret) return new Response(null, { status: 503 })
  const matches = (cronSecret && bearer && verifyTokenMatches(cronSecret, bearer)) ||
    (automationSecret && legacy && verifyTokenMatches(automationSecret, legacy))
  return matches ? null : new Response(null, { status: 401 })
}
