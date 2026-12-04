import { isSocialChannel } from '@/lib/social/channels'
import { connectionFor, validSignature } from '@/lib/social/meta'
import { receiveSocialDelivery } from '@/lib/social/webhook-handler'
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { captureFormLeads, readFormEvents } from '@/lib/meta/lead-ads'
import { formConnectionFor } from '@/lib/meta/integration'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

export const maxDuration = 60
type Context = { params: Promise<{ channel: string }> }

export async function GET(request: Request, { params }: Context) {
  const { channel } = await params
  const connection = isSocialChannel(channel) ? connectionFor(channel) : null
  const query = new URL(request.url).searchParams
  const token = query.get('hub.verify_token')
  const challenge = query.get('hub.challenge')
  if (!connection || !token || !challenge || query.get('hub.mode') !== 'subscribe' ||
      !verifyTokenMatches(connection.verifyToken, token)) {
    return new Response(null, { status: 403 })
  }
  return new Response(challenge)
}

export async function POST(request: Request, { params }: Context) {
  const { channel } = await params
  if (!isSocialChannel(channel)) return new Response(null, { status: 404 })
  const connection = connectionFor(channel)
  if (!connection) return new Response(null, { status: 503 })

  const raw = await readCappedBody(request)
  if (raw === null) return new Response(null, { status: 413 })
  if (!validSignature(raw, request.headers.get('x-hub-signature-256'), connection.appSecret)) {
    return new Response(null, { status: 401 })
  }

  let payload: unknown
  try { payload = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
  const stored = await receiveSocialDelivery(payload, channel, connection)
  if (!stored.ok) return stored

  // Messenger's Page subscription also carries Instant Form leads.
  try {
    const forms = channel === 'messenger' ? await formConnectionFor(connection.workspaceId) : null
    if (forms && forms.pageId === connection.accountId && forms.workspaceId === connection.workspaceId &&
        forms.appSecret === connection.appSecret) {
      const events = readFormEvents(raw, forms.pageId)
      if (events.size && !await captureFormLeads(events, forms)) return new Response(null, { status: 503 })
    }
  } catch {
    return new Response(null, { status: 500 })
  }
  return stored
}
