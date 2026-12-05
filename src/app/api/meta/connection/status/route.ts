import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { formConnectionFor, metaAppIdFor } from '@/lib/meta/integration';
import { readMetaIntegration } from '@/lib/meta/integration-store';
import { inspectToken, tokenHealth } from '@/lib/meta/token-check';
import {
  checkRateLimit,
  RATE_LIMITS,
  rateLimitResponse,
} from '@/lib/rate-limit';
import { socialConnectionFor } from '@/lib/social/meta';
import { META_GRAPH_VERSION } from '../../../../../../supabase/functions/_shared/meta-ad-attribution';

export const maxDuration = 30;

function result(
  status: 'connected' | 'notConfigured' | 'verificationFailed',
  reason?:
    | 'missingCredentials'
    | 'invalidToken'
    | 'wrongApp'
    | 'missingPermissions'
    | 'missingSubscription'
    | 'providerError'
) {
  return Response.json(
    { status, reason },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function GET(request: Request) {
  const channel = new URL(request.url).searchParams.get('channel');
  if (channel !== 'leads' && channel !== 'messenger') {
    return new Response(null, { status: 400 });
  }

  try {
    const { accountId, userId } = await requireRole('admin');
    const limit = await checkRateLimit(
      `meta-connection-status:${userId}:${channel}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const row = await readMetaIntegration(accountId);
    const form =
      channel === 'leads' ? await formConnectionFor(accountId, row) : null;
    const messenger =
      channel === 'messenger'
        ? await socialConnectionFor(accountId, 'messenger')
        : null;
    const pageId = form?.pageId ?? messenger?.accountId;
    const accessToken = form?.accessToken ?? messenger?.accessToken;
    const appSecret = form?.appSecret ?? messenger?.appSecret;
    if (!pageId || !accessToken) {
      return result(
        row?.pageId || row?.pageAccessToken
          ? 'verificationFailed'
          : 'notConfigured',
        row?.pageId || row?.pageAccessToken ? 'missingCredentials' : undefined
      );
    }

    const appId = row?.appId ?? (await metaAppIdFor(accountId));
    if (!appId || !appSecret)
      return result('verificationFailed', 'missingCredentials');
    const field = channel === 'leads' ? 'leadgen' : 'messages';
    const required = [
      channel === 'leads' ? 'leads_retrieval' : 'pages_messaging',
      'pages_manage_metadata',
    ];
    const subscriptionUrl = new URL(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(pageId)}/subscribed_apps?fields=id,subscribed_fields`
    );
    const signal = AbortSignal.timeout(10_000);

    try {
      const token = await inspectToken(appId, appSecret, accessToken);
      if (tokenHealth(token, []).status === 'error') {
        return result('verificationFailed', 'invalidToken');
      }
      if (token.appId !== appId)
        return result('verificationFailed', 'wrongApp');
      if (!required.every((scope) => token.scopes.includes(scope))) {
        return result('verificationFailed', 'missingPermissions');
      }

      while (true) {
        const response = await fetch(subscriptionUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
          redirect: 'error',
          signal,
        });
        if (!response.ok) return result('verificationFailed', 'providerError');
        const apps = (await response.json()) as {
          data?: { id: string; subscribed_fields?: string[] }[];
          paging?: { next?: string; cursors?: { after?: string } };
        };
        const subscription = apps.data?.find((app) => app.id === appId);
        if (subscription) {
          return subscription.subscribed_fields?.includes(field)
            ? result('connected')
            : result('verificationFailed', 'missingSubscription');
        }
        const cursor = apps.paging?.cursors?.after;
        if (
          !apps.paging?.next ||
          !cursor ||
          cursor === subscriptionUrl.searchParams.get('after')
        ) {
          return result('verificationFailed', 'missingSubscription');
        }
        subscriptionUrl.searchParams.set('after', cursor);
      }
    } catch {
      return result('verificationFailed', 'providerError');
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}
