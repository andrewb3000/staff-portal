import { toastApiError } from './toast-api-error';
import { ReportableError } from '@/utils/errors/reportable-error';
import { isAxiosError } from 'axios';

/**
 * For a `catch` that used to toast `err.message`. The API client already
 * toasts a failed request, so an `AxiosError`, or an error wrapping one as
 * its `cause`, is left alone. A `ReportableError` adds something that toast
 * cannot say, so it is shown either way. Anything else never reached the
 * client, so it gets its toast here and no failure ends up silent.
 */
export function toastUnreportedError(error: unknown): void {
  if (isAxiosError(error)) return;
  const wrapsRequest = error instanceof Error && isAxiosError(error.cause);
  if (wrapsRequest && !(error instanceof ReportableError)) return;
  toastApiError(error);
}
