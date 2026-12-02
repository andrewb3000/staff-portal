import { parseK8sMessage } from './error-parser';
import Axios, { type AxiosError } from 'axios';

/**
 * Body fields that carry an error's text, in the order the old toast read
 * them; `reason` and `cause` are last resorts for bodies with nothing else.
 */
const MESSAGE_KEYS = ['error', 'message', 'detail', 'description', 'reason', 'cause'] as const;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;

const asText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** A body that is a web page (a gateway's error page), not a message. */
const looksLikeMarkup = (text: string): boolean => text.trimStart().startsWith('<');

const bodyMessage = (data: unknown): string | undefined => {
  const text = asText(data);
  if (text) return looksLikeMarkup(text) ? undefined : text;
  const body = asRecord(data);
  return MESSAGE_KEYS.map((key) => asText(body?.[key])).find((value) => value !== undefined);
};

/**
 * Shapes an `AxiosError` the way datum-ui's `describeApiError` reads an
 * error: `{ message, status, reason, details, requestId }`. It reads a K8s
 * `Status` body and staff-portal's `{ error }` body, and falls back to
 * axios's own message when the request got no response or a web page. The
 * headline is humanized with `parseK8sMessage`, and the server's text stays
 * in `originalMessage` for "Show details". Anything that isn't an
 * `AxiosError` passes through unchanged.
 */
export function toApiErrorLike(error: unknown): unknown {
  if (!Axios.isAxiosError(error)) return error;

  const { response } = error as AxiosError;
  const body = asRecord(response?.data);
  const reason = asText(body?.reason);
  const details = asRecord(body?.details);
  const requestId = asText(body?.requestId);

  const text =
    bodyMessage(response?.data) ?? asText(error.message) ?? 'An unexpected error occurred';
  const message = parseK8sMessage(text);

  return {
    message,
    ...(message !== text && { originalMessage: text }),
    ...(response?.status !== undefined && { status: response.status }),
    ...(reason && { reason }),
    ...(details && { details }),
    ...(requestId && { requestId }),
  };
}
