import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { configuredSources, liveFeedbackEnabled, metaTestCode } from '@/lib/conversions/providers'
import { drainConversionQueue } from '@/lib/conversions/worker'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { formConnectionFor, formVerifyTokenFor, loadConversionSettings } from '@/lib/meta/integration'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

export const maxDuration = 60
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const settings = await loadConversionSettings(accountId)
    const sources = configuredSources(settings)
    const available = sources.length > 0
    // The newest event Meta accepted per source: proof of delivery, unlike a saved setup.
    const lastAccepted = Object.fromEntries((await Promise.all(sources.map(async source => {
      const { data } = await supabaseAdmin().from('conversion_feedback_events').select('sent_at')
        .eq('account_id', accountId).eq('source', source).eq('state', 'accepted').not('sent_at', 'is', null)
        .order('sent_at', { ascending: false }).limit(1).maybeSingle<{ sent_at: string }>()
      return data ? [[source, data.sent_at]] : []
    }))).flat())
    return Response.json({
      lastAccepted,
      // `sendEnabled` is the workspace's "Send to Meta" switch; `live` is whether events actually go live here.
      available, sources, live: available && liveFeedbackEnabled(settings), sendEnabled: settings.live,
      metaTestSources: sources.filter(source => Boolean(metaTestCode(source, settings))),
      metaIntake: {
        callbackConfigured: Boolean(await formVerifyTokenFor(accountId)),
        deliveryConfigured: Boolean(await formConnectionFor(accountId)),
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin', 'capi')
    const settings = await loadConversionSettings(accountId)
    if (!configuredSources(settings).length) return Response.json({ error: 'workspace_not_configured' }, { status: 503 })
    const allowLive = liveFeedbackEnabled(settings)
    if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return new Response(null, { status: 415 })
    }
    const raw = await readCappedBody(request, 4096)
    if (raw === null) return new Response(null, { status: 413 })
    let body
    try { body = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
    if (body?.action === 'run') return Response.json(await drainConversionQueue(accountId))
    if (body?.action === 'save') {
      // Rules are always live; a channel's Test Events code decides whether its events are tests.
      const { source, stage, destination, delivery } = body.rule ?? {}
      if (typeof source !== 'string' || !['qualified', 'converted'].includes(stage) ||
        typeof destination !== 'string' || !/^[a-z\d_ ]{1,80}$/i.test(destination) ||
        !['manual', 'automatic', 'off'].includes(delivery)) {
        return new Response(null, { status: 400 })
      }
      const { data, error } = await supabaseAdmin().rpc('save_conversion_feedback_rule', {
        p_account_id: accountId, p_source: source, p_stage: stage, p_destination: destination,
        p_delivery: delivery, p_test_mode: false, p_allow_live: allowLive,
      })
      if (error) return new Response(null, { status: error.code === '23514' ? 400 : 503 })
      return new Response(null, { status: data ? 204 : 409 })
    }
    if (body?.action === 'retry' && typeof body.eventId === 'string' && uuid.test(body.eventId)) {
      const { data, error } = await supabaseAdmin().rpc('retry_conversion_feedback', {
        p_account_id: accountId, p_event_id: body.eventId, p_allow_live: allowLive,
      })
      if (error) return new Response(null, { status: 503 })
      if (!data) return new Response(null, { status: 409 })
      return Response.json({ eventId: body.eventId })
    }
    if (body?.action !== 'queue' || typeof body.leadId !== 'string' ||
      !uuid.test(body.leadId) ||
      !['qualified', 'converted'].includes(body.stage)) return new Response(null, { status: 400 })

    const { data, error } = await supabaseAdmin().rpc('request_conversion_feedback', {
      p_account_id: accountId, p_lead_id: body.leadId, p_stage: body.stage,
      p_allow_live: allowLive,
    })
    if (error) return new Response(null, { status: 503 })
    if (!data) return Response.json({ error: 'no_configured_milestone' }, { status: 422 })
    return Response.json({ eventId: data })
  } catch (error) {
    return toErrorResponse(error)
  }
}
