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

interface SafeErrorFields {
  readonly name?: string;
  readonly message: string;
  readonly code?: string | number;
  readonly status?: number;
}

const stringField = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const numberField = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

/**
 * The fields of a caught value that are safe to log. Upstream errors can
 * carry request headers and response bodies, so only the name, message,
 * code and status are kept.
 */
export function safeErrorFields(error: unknown): SafeErrorFields {
  if (typeof error !== 'object' || error === null) {
    return { message: String(error) };
  }

  const fields = error as Record<string, unknown>;
  const response = fields.response as Record<string, unknown> | undefined;
  const code = fields.code;

  return {
    name: stringField(fields.name),
    message: stringField(fields.message) ?? stringField(fields.statusText) ?? 'Unknown error',
    code: typeof code === 'string' || typeof code === 'number' ? code : undefined,
    status:
      numberField(fields.status) ?? numberField(fields.statusCode) ?? numberField(response?.status),
  };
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
    reqLogger.debug('Full error details', { error: safeErrorFields(error) });
  }

  const { response, status } = await createErrorResponse(reqId, error, path);
  return c.json(response, status as ContentfulStatusCode);
}
