import { validSignature } from '@/lib/social/meta'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { captureFormLeads, readFormEvents } from './lead-ads'
import type { FormConnection } from './integration'

/** Answers Meta's callback verification for a Page `leadgen` subscription. */
export function verifyFormCallback(request: Request, verifyToken: string | undefined) {
  const query = new URL(request.url).searchParams
  const token = query.get('hub.verify_token')
  const challenge = query.get('hub.challenge')
  if (!verifyToken || !token || !challenge || query.get('hub.mode') !== 'subscribe' ||
      !verifyTokenMatches(verifyToken, token)) return new Response(null, { status: 403 })
  return new Response(challenge)
}

/** Imports the Instant Form leads in a signed `leadgen` delivery. A 503 makes Meta retry. */
export async function receiveFormDelivery(request: Request, connection: FormConnection | null) {
  if (!connection) return new Response(null, { status: 503 })
  const raw = await readCappedBody(request)
  if (raw === null) return new Response(null, { status: 413 })
  if (!validSignature(raw, request.headers.get('x-hub-signature-256'), connection.appSecret)) {
    return new Response(null, { status: 401 })
  }
  let events: ReturnType<typeof readFormEvents>
  try {
    events = readFormEvents(raw, connection.pageId)
  } catch {
    return new Response(null, { status: 400 })
  }
  if (events.size && !await captureFormLeads(events, connection)) return new Response(null, { status: 503 })
  return new Response('EVENT_RECEIVED')
}
