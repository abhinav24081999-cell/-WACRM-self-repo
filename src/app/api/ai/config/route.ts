import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { isUuid } from '@/lib/api/v1/pagination'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeN8nUrl, N8N_MODEL } from '@/lib/ai/providers/n8n'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { getT } from '@/lib/i18n/translate'
import { GEMINI_AUTO_MODEL } from '@/lib/ai/defaults'
import { isInboxChannel } from '@/lib/social/channels'

const t = getT('Api')

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

function databaseError(operation: string, code: string, fallback: string) {
  console.error(`[ai/config] ${operation} failed`, { code })
  if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(code)) {
    return NextResponse.json(
      { error: t('ai.configSchemaNotReady'), code: 'ai_schema_not_ready' },
      { status: 503 },
    )
  }
  return NextResponse.json({ error: fallback }, { status: 500 })
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. The encrypted key is NEVER returned — only a
 * `has_key` flag; the settings form shows a masked placeholder.
 */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()

    const { data, error } = await supabase
      .from('ai_configs')
      // `api_key` is selected only to derive `has_key` — it is stripped
      // out below and never returned to the client.
      .select(
        'provider, model, base_url, system_prompt, is_active, auto_reply_enabled, auto_reply_channels, auto_reply_max_per_conversation, handoff_agent_id, api_key, embeddings_api_key, qualification_criteria, apply_qualified_status, qualified_tag_id, agent_name, agent_purpose, agent_language',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) return databaseError('load', error.code, t('ai.loadConfigFailed'))

    if (!data) return NextResponse.json({ configured: false })
    // The keys are selected only to derive the has_* flags; neither is
    // returned to the client.
    const { api_key, embeddings_api_key, ...safe } = data
    return NextResponse.json({
      configured: true,
      has_key: !!api_key,
      has_embeddings_key: !!embeddings_api_key,
      ...safe,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Upsert the account's AI config. Validates the key with the provider
 * before persisting (mirrors the WhatsApp config verifying with Meta
 * first), then stores the key AES-256-GCM-encrypted. When `api_key` is
 * omitted the existing stored key is reused (the form sends it only
 * when the user re-enters it).
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin', 'ai')

    const limit = await checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad(t('common.invalidRequestBody'))

    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'gemini' && provider !== 'n8n' && provider !== 'openai_compatible') {
      return bad(t('ai.providerInvalid'))
    }
    const model = provider === 'n8n' ? N8N_MODEL : typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) return bad(t('ai.modelRequired'))

    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''

    const systemPrompt =
      typeof body.system_prompt === 'string' && body.system_prompt.trim()
        ? body.system_prompt.trim()
        : null
    const name = typeof body.agent_name === 'string' ? body.agent_name.trim() : ''
    const purpose = typeof body.agent_purpose === 'string' ? body.agent_purpose.trim() : ''
    const language = body.agent_language ?? 'auto'
    if (name.length > 80 || purpose.length > 240 || !['auto', 'English', 'Hindi', 'Hinglish'].includes(language)) {
      return bad('Check the agent name, purpose and language.')
    }
    const criteriaProvided = 'qualification_criteria' in body
    const criteria = typeof body.qualification_criteria === 'string' ? body.qualification_criteria.trim() : ''
    if (criteria.length > 4000) return bad('Use up to 4,000 characters for qualification criteria.')
    const tagProvided = 'qualified_tag_id' in body
    const tagId = typeof body.qualified_tag_id === 'string' ? body.qualified_tag_id.trim() : ''
    if (tagId) {
      if (!isUuid(tagId)) return bad('Choose a tag from this workspace.')
      const { data: tag } = await supabase.from('tags').select('id').eq('account_id', accountId).eq('id', tagId).maybeSingle()
      if (!tag) return bad('Choose a tag from this workspace.')
    }
    const isActive = body.is_active === true
    const autoReplyEnabled = body.auto_reply_enabled === true
    const channels = body.auto_reply_channels
    if (channels !== undefined && (!Array.isArray(channels) || !channels.every(isInboxChannel))) {
      return bad(t('ai.configInvalidChannels'))
    }

    let maxPer = Number(body.auto_reply_max_per_conversation)
    if (!Number.isFinite(maxPer)) maxPer = 3
    maxPer = Math.min(20, Math.max(1, Math.floor(maxPer)))

    // Handoff routing target for auto-reply. A non-empty string must be a
    // member of this account (else the conversation would be assigned to a
    // stranger); an empty string / null means "leave unassigned" (the
    // shared queue). Absent → left unchanged on update below.
    const rawHandoff =
      typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
    const handoffProvided = 'handoff_agent_id' in body
    let handoffAgentId: string | null = null
    if (rawHandoff) {
      const { data: member } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', rawHandoff)
        .maybeSingle()
      if (!member) return bad(t('ai.handoffNotMember'))
      handoffAgentId = rawHandoff
    }

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    // Embeddings key (optional, for semantic KB search): a non-empty
    // string sets/replaces it; an explicit null clears it; absent leaves
    // it unchanged. The form only sends it when the admin edits it.
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null

    // Reuse the stored key when the form didn't send a fresh one.
    const { data: existing, error: existingError } = await supabase
      .from('ai_configs')
      .select('id, provider, model, base_url, api_key')
      .eq('account_id', accountId)
      .maybeSingle()
    if (existingError) return databaseError('read before save', existingError.code, t('ai.saveConfigFailed'))

    let apiKeyPlain: string
    let baseUrl: string | null = null
    if (provider === 'n8n' || provider === 'openai_compatible') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === provider
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return bad(t('ai.baseUrlRequired'))
      try {
        if (provider === 'n8n') normalizeN8nUrl(candidate)
        else normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return bad(err instanceof AiError ? err.message : t('ai.baseUrlInvalid'))
      }
      baseUrl = candidate
    }
    if (rawKey) {
      apiKeyPlain = rawKey
    } else if (existing?.api_key && canReuseStoredAiKey(existing, provider, baseUrl)) {
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return bad(t('ai.storedKeyReenter'))
      }
    } else {
      return bad(t('ai.apiKeyRequired'))
    }

    // Only spend a provider round-trip when the credentials that affect
    // reachability actually changed. A save that just flips a toggle or
    // edits the system prompt on an existing, already-validated config
    // skips the call — no wasted token/latency on the account's key.
    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      model !== existing.model ||
      baseUrl !== (existing.base_url ?? null)

    let savedModel = model
    if (credentialsChanged) {
      try {
        const testedModel = await validateAiCredentials({
          provider,
          model,
          apiKey: apiKeyPlain,
          baseUrl,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: maxPer,
          handoffAgentId: null,
          embeddingsApiKey: null,
        })
        if (provider === 'gemini' && model !== GEMINI_AUTO_MODEL && testedModel) savedModel = testedModel
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: err.message, code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] validation error:', err)
        return bad(t('ai.validateWithProviderFailed'))
      }
    }

    // Validate a new embeddings key before storing (a cheap 1-input
    // embed), same "verify before save" discipline as the chat key.
    if (rawEmbeddingsKey) {
      try {
        await embedTexts(rawEmbeddingsKey, ['ping'])
      } catch (err) {
        if (err instanceof AiError) {
          return NextResponse.json(
            { error: t('ai.embeddingsKeyError', { message: err.message }), code: err.code },
            { status: 400 },
          )
        }
        console.error('[ai/config POST] embeddings validation error:', err)
        return bad(t('ai.validateEmbeddingsFailed'))
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null
    const shared: Record<string, unknown> = {
      provider,
      model: savedModel,
      base_url: baseUrl,
      system_prompt: systemPrompt,
      is_active: isActive,
      auto_reply_enabled: autoReplyEnabled,
      auto_reply_max_per_conversation: maxPer,
    }
    // Only touch the handoff target when the form actually sent the field,
    // so a partial save (e.g. flipping a toggle) doesn't wipe it.
    if (handoffProvided) shared.handoff_agent_id = handoffAgentId
    if (channels !== undefined) shared.auto_reply_channels = [...new Set(channels)]
    if ('agent_name' in body) shared.agent_name = name || null
    if ('agent_purpose' in body) shared.agent_purpose = purpose || null
    if ('agent_language' in body) shared.agent_language = language
    if (criteriaProvided) shared.qualification_criteria = criteria || null
    if (tagProvided) shared.qualified_tag_id = tagId || null
    if ('apply_qualified_status' in body) shared.apply_qualified_status = body.apply_qualified_status === true
    if (rawEmbeddingsKey) {
      shared.embeddings_api_key = encrypt(rawEmbeddingsKey)
    } else if (clearEmbeddingsKey) {
      shared.embeddings_api_key = null
    }

    if (existing) {
      const { error: upErr } = await supabase
        .from('ai_configs')
        .update(encryptedKey ? { ...shared, api_key: encryptedKey } : shared)
        .eq('account_id', accountId)
      if (upErr) return databaseError('update', upErr.code, t('ai.saveConfigFailed'))
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        api_key: encryptedKey, // guaranteed non-null: rawKey required when no existing row
        ...shared,
      })
      if (insErr) return databaseError('insert', insErr.code, t('ai.saveConfigFailed'))
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 *
 * Removes the account's AI config (turns everything off and forgets the
 * key). Also used to recover from a corrupted encrypted key.
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId)
    if (error) return databaseError('delete', error.code, t('ai.deleteConfigFailed'))
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
