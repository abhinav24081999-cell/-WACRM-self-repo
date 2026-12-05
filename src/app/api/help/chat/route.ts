import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { latestUserMessage } from '@/lib/ai/query';
import { AiError, type ChatMessage } from '@/lib/ai/types';
import {
  helpDocsFor,
  helpSystemPrompt,
  workspaceStatus,
} from '@/lib/help/assistant';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');
const MAX_TURNS = 12;
const MAX_CHARS = 4000;

/**
 * POST /api/help/chat  (admin+)
 *
 * The CRM help assistant: answers an admin's questions about WACRM from the product guides and a
 * secret-free summary of their own workspace, using the workspace's own AI key. Read-only: it never
 * changes settings or sends anything. Stateless: the client sends the running transcript each turn.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');

    const limit = await checkRateLimit(
      `help-chat:${userId}`,
      RATE_LIMITS.aiDraft
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    const messages: ChatMessage[] = (
      Array.isArray(body?.messages) ? body.messages : []
    )
      .filter(
        (m: unknown): m is ChatMessage =>
          !!m &&
          typeof m === 'object' &&
          ((m as ChatMessage).role === 'user' ||
            (m as ChatMessage).role === 'assistant') &&
          typeof (m as ChatMessage).content === 'string' &&
          (m as ChatMessage).content.trim().length > 0
      )
      .slice(-MAX_TURNS)
      .map((m: ChatMessage) => ({
        role: m.role,
        content: m.content.slice(0, MAX_CHARS),
      }));
    if (messages.at(-1)?.role !== 'user') {
      return NextResponse.json(
        { error: t('ai.sendMessageToTest') },
        { status: 400 }
      );
    }

    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
    }).catch(() => {
      throw new AiError(t('ai.storedKeyUndecryptable'), {
        code: 'key_decrypt_failed',
        status: 400,
      });
    });
    if (!config)
      return NextResponse.json(
        { error: t('ai.noAgentConfigured'), code: 'ai_not_configured' },
        { status: 400 }
      );
    // The help assistant needs a model it can call directly; an n8n workflow answers customers, not admins.
    if (config.provider === 'n8n') {
      return NextResponse.json(
        { error: t('ai.noAgentConfigured'), code: 'ai_not_configured' },
        { status: 400 }
      );
    }

    const [docs, status] = await Promise.all([
      helpDocsFor(latestUserMessage(messages)),
      workspaceStatus(accountId),
    ]);
    const { text } = await generateReply({
      // The workspace's agent persona and language rules are for customers; the help assistant uses its own.
      config: {
        ...config,
        agentPurpose: undefined,
        agentLanguage: undefined,
        qualificationCriteria: undefined,
      },
      systemPrompt: helpSystemPrompt(docs, status),
      messages,
    });
    return NextResponse.json({ reply: text });
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return toErrorResponse(err);
  }
}
