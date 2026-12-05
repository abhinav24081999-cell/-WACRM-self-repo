import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  isGraphObject,
  MetaGraphResponseError,
  readMetaGraphObject,
} from '@/lib/meta/graph-response';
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

type Step = 'token' | 'page' | 'subscriptions';
type Reason =
  | 'missingCredentials'
  | 'invalidToken'
  | 'wrongApp'
  | 'wrongPage'
  | 'notPageToken'
  | 'missingPermissions'
  | 'missingSubscription'
  | 'messengerNotLinked'
  | 'providerTimeout'
  | 'invalidProviderResponse'
  | 'tokenInspectionRejected'
  | 'pageAccessDenied'
  | 'pageReadRejected'
  | 'providerRateLimited'
  | 'providerError';

type Diagnostic = {
  step: Step;
  httpStatus?: number;
  code?: number;
  subcode?: number;
  traceId?: string;
  permissions?: string[];
};

function result(
  status: 'connected' | 'notConfigured' | 'verificationFailed',
  reason?: Reason,
  diagnostic?: Diagnostic
) {
  return Response.json(
    { status, reason, diagnostic },
    {
      headers: { 'Cache-Control': 'private, no-store' },
    }
  );
}

function graphFailure(error: unknown, step: Step, channel: string) {
  const graph = error instanceof MetaGraphResponseError ? error : undefined;
  const diagnostic = { step, ...graph?.details };
  const { code, httpStatus } = diagnostic;
  let reason: Reason = 'providerError';

  if (
    error instanceof Error &&
    ['TimeoutError', 'AbortError'].includes(error.name)
  ) {
    reason = 'providerTimeout';
  } else if (graph?.malformed) {
    reason = 'invalidProviderResponse';
  } else if (
    httpStatus === 429 ||
    [4, 17, 32, 613, 80001].includes(code ?? -1)
  ) {
    reason = 'providerRateLimited';
  } else if (
    step === 'token' &&
    graph &&
    httpStatus !== undefined &&
    httpStatus < 500
  ) {
    reason = 'tokenInspectionRejected';
  } else if (code === 190) {
    reason = 'invalidToken';
  } else if (code === 10 || code === 200 || httpStatus === 403) {
    reason = 'pageAccessDenied';
  } else if (code === 100 || code === 210 || httpStatus === 404) {
    reason = 'pageReadRejected';
  }

  console.warn('[meta/page-verification]', { channel, reason, ...diagnostic });
  return result('verificationFailed', reason, diagnostic);
}

async function readPageGraph(
  url: URL,
  accessToken: string,
  signal: AbortSignal
) {
  return readMetaGraphObject(
    await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      redirect: 'error',
      signal,
    })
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
    const pageId = form?.pageId ?? messenger?.accountId ?? row?.pageId;
    const accessToken =
      form?.accessToken ?? messenger?.accessToken ?? row?.pageAccessToken;
    const appSecret = form?.appSecret ?? messenger?.appSecret ?? row?.appSecret;
    if (!pageId || !accessToken) {
      const partiallyConfigured = pageId || accessToken;
      return partiallyConfigured
        ? result('verificationFailed', 'missingCredentials')
        : result('notConfigured');
    }

    const appId = row?.appId ?? (await metaAppIdFor(accountId));
    if (!appId || !appSecret)
      return result('verificationFailed', 'missingCredentials');

    const field = channel === 'leads' ? 'leadgen' : 'messages';
    const required = [
      'pages_show_list',
      'pages_manage_metadata',
      channel === 'leads' ? 'leads_retrieval' : 'pages_messaging',
    ];
    const base = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
    let step: Step = 'token';
    try {
      const token = await inspectToken(appId, appSecret, accessToken);
      if (
        tokenHealth(token, []).status === 'error' ||
        (token.dataAccessExpiresAt &&
          Date.parse(token.dataAccessExpiresAt) <= Date.now())
      ) {
        return result('verificationFailed', 'invalidToken');
      }
      if (!token.appId)
        throw new MetaGraphResponseError({ httpStatus: 200 }, true);
      if (token.appId !== appId)
        return result('verificationFailed', 'wrongApp');
      if (token.type && token.type !== 'page')
        return result('verificationFailed', 'notPageToken');
      if (token.pageId && token.pageId !== pageId)
        return result('verificationFailed', 'wrongPage');
      const permissions = required.filter(
        (scope) => !token.scopes.includes(scope)
      );
      if (permissions.length)
        return result('verificationFailed', 'missingPermissions', {
          step,
          permissions,
        });

      // Page tokens usually report profile_id. Resolve /me when Meta leaves it out.
      if (!token.pageId || !token.type) {
        step = 'page';
        const page = await readPageGraph(
          new URL(`${base}/me?fields=id`),
          accessToken,
          AbortSignal.timeout(6_000)
        );
        if (typeof page.id !== 'string')
          throw new MetaGraphResponseError({ httpStatus: 200 }, true);
        if (page.id !== pageId)
          return result('verificationFailed', 'wrongPage');
      }

      step = 'subscriptions';
      const url = new URL(
        `${base}/${encodeURIComponent(pageId)}/subscribed_apps?fields=id,subscribed_fields`
      );
      const signal = AbortSignal.timeout(9_000);
      const visited = new Set<string>();
      while (true) {
        const body = await readPageGraph(url, accessToken, signal);
        if (
          !Array.isArray(body.data) ||
          body.data.some(
            (app) => !isGraphObject(app) || typeof app.id !== 'string'
          )
        ) {
          throw new MetaGraphResponseError({ httpStatus: 200 }, true);
        }
        const subscription = body.data.find((app) => app.id === appId);
        if (subscription) {
          if (
            !Array.isArray(subscription.subscribed_fields) ||
            subscription.subscribed_fields.some(
              (value: unknown) => typeof value !== 'string'
            )
          ) {
            throw new MetaGraphResponseError({ httpStatus: 200 }, true);
          }
          if (!subscription.subscribed_fields.includes(field))
            return result('verificationFailed', 'missingSubscription');
          if (channel === 'messenger' && !messenger)
            return result('verificationFailed', 'messengerNotLinked');
          return result('connected');
        }
        const paging = isGraphObject(body.paging) ? body.paging : undefined;
        if (!paging?.next)
          return result('verificationFailed', 'missingSubscription');
        const cursor = isGraphObject(paging.cursors)
          ? paging.cursors.after
          : undefined;
        if (typeof cursor !== 'string' || !cursor || visited.has(cursor)) {
          throw new MetaGraphResponseError({ httpStatus: 200 }, true);
        }
        // Keep the bearer token on the original Graph endpoint.
        visited.add(cursor);
        url.searchParams.set('after', cursor);
      }
    } catch (error) {
      return graphFailure(error, step, channel);
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}
