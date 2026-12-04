import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { listGeminiModels } from '@/lib/ai/providers/gemini'
import { validateAiCredentials } from '@/lib/ai/validate'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeN8nUrl, N8N_MODEL } from '@/lib/ai/providers/n8n'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/test  (admin+)
 *
 * "Test key" button: validate a candidate provider/model/key against
 * the provider WITHOUT saving. When `api_key` is omitted the stored
 * key is used, so an admin can re-test an existing config (e.g. after
 * changing the model). Returns `{ ok: true }` on success, 400 with the
 * provider's message on failure.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin', 'ai')

    const limit = await checkRateLimit(`ai-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'gemini' && provider !== 'n8n' && provider !== 'openai_compatible') {
      return NextResponse.json(
        { error: t('ai.providerInvalid') },
        { status: 400 },
      )
    }
    const model = provider === 'n8n' ? N8N_MODEL : typeof body.model === 'string' ? body.model.trim() : ''
    const discover = provider === 'gemini' && body.discover_models === true
    if (!model && !discover) {
      return NextResponse.json({ error: t('ai.modelRequired') }, { status: 400 })
    }
    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''
    let existing: { api_key: string; provider: AiProvider; base_url: string | null } | null = null

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    let apiKeyPlain = rawKey
    if (!apiKeyPlain || provider === 'openai_compatible') {
      const { data } = await supabase
        .from('ai_configs')
        .select('api_key, provider, base_url')
        .eq('account_id', accountId)
        .maybeSingle()
      existing = data as unknown as { api_key: string; provider: AiProvider; base_url: string | null } | null
    }
    let baseUrl: string | null = null
    if (provider === 'n8n' || provider === 'openai_compatible') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === provider
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return NextResponse.json({ error: t('ai.baseUrlRequired'), code: 'invalid_base_url' }, { status: 400 })
      try {
        if (provider === 'n8n') normalizeN8nUrl(candidate)
        else normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return NextResponse.json({ error: err instanceof AiError ? err.message : t('ai.baseUrlInvalid'), code: 'invalid_base_url' }, { status: 400 })
      }
      baseUrl = candidate
    }

    if (!apiKeyPlain) {
      if (!existing?.api_key || !canReuseStoredAiKey(existing, provider, baseUrl)) {
        return NextResponse.json(
          { error: t('ai.enterApiKey') },
          { status: 400 },
        )
      }
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return NextResponse.json(
          { error: t('ai.storedKeyReenter') },
          { status: 400 },
        )
      }
    }

    try {
      if (discover) return NextResponse.json({ models: await listGeminiModels(apiKeyPlain) })
      const testedModel = await validateAiCredentials({
        provider,
        model,
        apiKey: apiKeyPlain,
        baseUrl,
        systemPrompt: null,
        isActive: true,
        autoReplyEnabled: false,
        autoReplyMaxPerConversation: 3,
        handoffAgentId: null,
        embeddingsApiKey: null,
      })
      return NextResponse.json(testedModel ? { ok: true, model: testedModel } : { ok: true })
    } catch (err) {
      if (err instanceof AiError) {
        const error = { error: err.message, code: err.code }
        if (provider === 'gemini' && !discover && err.code === 'unsupported_model') {
          const models = await listGeminiModels(apiKeyPlain, 5000).catch(() => undefined)
          if (models) {
            const rejectedModel = model.replace(/^models\//, '')
            return NextResponse.json({ ...error, models: models.filter(id => id !== rejectedModel) }, { status: 400 })
          }
        }
        return NextResponse.json(error, { status: 400 })
      }
      console.error('[ai/test] validation error:', err)
      return NextResponse.json(
        { error: t('ai.validateFailed') },
        { status: 400 },
      )
    }

  } catch (err) {
    return toErrorResponse(err)
  }
}
