import { logApiError } from '@/server/logger';
import { createErrorResponse, extractRequestContext } from '@/server/response';
import { env } from '@/utils/config/env.server';
import { captureApiError, createRequestLogger } from '@/utils/logger';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

interface ApiErrorOptions {
  /** When the handler started, from `performance.now()`, for the logged duration. */
  readonly startTime: number;
  /** The `path` the JSON error body names. */
  readonly path: string;
  /** The path logged and sent to Sentry. Defaults to the request path. */
  readonly logPath?: string;
}

/**
 * Answers a failed API route the one way every route does: log the error,
 * report it to Sentry, and reply with the JSON error body and its status.
 */
export async function respondWithApiError(
  c: Context,
  error: unknown,
  { startTime, path, logPath = c.req.path }: ApiErrorOptions
): Promise<Response> {
  const reqLogger = createRequestLogger(c);
  const reqId: string = c.get('requestId');
  const { method, userAgent, ip } = extractRequestContext(c);

  await logApiError(reqLogger, error, {
    path: logPath,
    method,
    duration: Math.round(performance.now() - startTime),
    userAgent,
    ip,
  });

  if (error instanceof Error) {
    captureApiError(error, { url: logPath, method, requestId: reqId });
  }

  if (env.isDebug) {
    reqLogger.debug('Full error details', { error });
  }

  const { response, status } = await createErrorResponse(reqId, error, path);
  return c.json(response, status as ContentfulStatusCode);
}
