import { describedAdvice } from './access-advice';
import { API_GROUP_LABELS } from '@/utils/errors/api-group-labels';
import { errorOwnMessage } from '@/utils/errors/error-text';
import { describeApiError, type ErrorDescription } from '@datum-cloud/datum-ui/error-content';

const FORBIDDEN = 403;

/** The status an error carries: the route response's, else its own. */
function statusOf(error: unknown, status: number | undefined): number | undefined {
  if (status !== undefined) return status;
  const own = error as { status?: unknown; statusCode?: unknown } | null | undefined;
  return [own?.status, own?.statusCode].find((value) => typeof value === 'number');
}

/**
 * A route error body has no status of its own: it sits on the
 * `ErrorResponse`. Folding it in lets `describeApiError` read a denial as one.
 * The body's own status, if any, wins.
 */
function withStatus(error: unknown, status: number | undefined): unknown {
  if (status === undefined || error instanceof Error) return error;
  if (typeof error !== 'object' || error === null) return error;
  return { status, ...error };
}

/**
 * What the error page says about an error. A permission denial gets a plain
 * headline that names the product area, what to do next, and the raw text for
 * "Error details". Any other error keeps its own message as the headline:
 * describeApiError's item-level wording ("This item no longer exists") fits a
 * failed request, not a missing page. `error` is a thrown error or a route
 * error body, and `status` is the route error response's status.
 */
export function describeErrorPage(error: unknown, status: number | undefined): ErrorDescription {
  const described = describeApiError(withStatus(error, status), {
    apiGroupLabels: API_GROUP_LABELS,
  });
  if (statusOf(error, status) !== FORBIDDEN) {
    return {
      title: errorOwnMessage(error) ?? described.title,
      ...(described.requestId && { requestId: described.requestId }),
    };
  }

  const description = describedAdvice(described.description);
  return { ...described, ...(description && { description }) };
}
