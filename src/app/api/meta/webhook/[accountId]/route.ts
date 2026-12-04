import { after } from 'next/server'
import { formConnectionFor } from '@/lib/meta/integration'
import { markWebhookReceived, readMetaIntegration, readWhatsAppAssets, type WebhookKind } from '@/lib/meta/integration-store'
import { captureFormLeads, readFormEvents } from '@/lib/meta/lead-ads'
import { verifyFormCallback } from '@/lib/meta/form-webhook'
import { socialConnectionFor, validSignature } from '@/lib/social/meta'
import { receiveSocialDelivery } from '@/lib/social/webhook-handler'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { receiveWhatsAppDelivery, scopeWhatsAppDelivery, type WebhookDelivery } from '@/lib/whatsapp/webhook-handler'

// One callback URL per workspace for every Meta product of the client's own app: WhatsApp, the
// Facebook Page (Messenger and Instant Form leads) and Instagram. Each delivery is verified with that
// workspace's own app secret, and only that workspace's own numbers, Page and Instagram account are
// processed, so one client's app can never write into another client's workspace.

export const maxDuration = 60
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
type Context = { params: Promise<{ accountId: string }> }

export async function GET(request: Request, { params }: Context) {
  const { accountId } = await params
  if (!uuid.test(accountId)) return new Response(null, { status: 404 })
  try {
    return verifyFormCallback(request, (await readMetaIntegration(accountId))?.verifyToken)
  } catch {
    return new Response(null, { status: 503 })
  }
}

export async function POST(request: Request, { params }: Context) {
  const { accountId } = await params
  if (!uuid.test(accountId)) return new Response(null, { status: 404 })
  const raw = await readCappedBody(request)
  if (raw === null) return new Response(null, { status: 413 })

  let app
  try { app = await readMetaIntegration(accountId) } catch { return new Response(null, { status: 503 }) }
  if (!app?.appSecret) return new Response(null, { status: 404 })
  if (!validSignature(raw, request.headers.get('x-hub-signature-256'), app.appSecret)) {
    return new Response(null, { status: 401 })
  }

  let payload: { object?: unknown; entry?: { changes?: { field?: unknown }[] }[] }
  try { payload = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }

  const received: WebhookKind[] = []
  let response: Response
  try {
    response = await dispatch(accountId, raw, payload, received)
  } catch (error) {
    console.error('[meta-webhook] Could not process a workspace delivery', {
      object: typeof payload.object === 'string' ? payload.object : undefined,
      code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
    })
    response = new Response(null, { status: 503 })
  }
  if (received.length) after(async () => {
    await Promise.all(received.map(kind => markWebhookReceived(accountId, kind)))
      .catch(() => console.error('[meta-webhook] Could not record the webhook time'))
  })
  return response
}

async function dispatch(
  accountId: string, raw: string, payload: { object?: unknown; entry?: { changes?: { field?: unknown }[] }[] },
  received: WebhookKind[],
): Promise<Response> {
  if (payload.object === 'whatsapp_business_account') {
    const scoped = scopeWhatsAppDelivery(payload as WebhookDelivery, await readWhatsAppAssets(accountId))
    if (!scoped.entry?.length) return new Response('EVENT_RECEIVED')
    received.push('whatsapp')
    return receiveWhatsAppDelivery(scoped)
  }

  if (payload.object === 'instagram') {
    const connection = await socialConnectionFor(accountId, 'instagram')
    if (!connection) return new Response('EVENT_RECEIVED')
    received.push('social')
    return receiveSocialDelivery(payload, 'instagram', connection)
  }

  if (payload.object === 'page') {
    // One Page subscription carries both Messenger messages and Instant Form leads.
    const messenger = await socialConnectionFor(accountId, 'messenger')
    if (messenger) {
      const stored = await receiveSocialDelivery(payload, 'messenger', messenger)
      if (!stored.ok) return stored
      received.push('social')
    }
    const hasLeads = payload.entry?.some(entry => entry.changes?.some(change => change.field === 'leadgen'))
    const forms = hasLeads ? await formConnectionFor(accountId) : null
    if (forms) {
      const events = readFormEvents(raw, forms.pageId)
      if (events.size) {
        if (!await captureFormLeads(events, forms)) return new Response(null, { status: 503 })
        received.push('leads')
      }
    }
    return new Response('EVENT_RECEIVED')
  }

  // Other objects are acknowledged so Meta does not keep retrying them.
  return new Response('EVENT_RECEIVED')
}
