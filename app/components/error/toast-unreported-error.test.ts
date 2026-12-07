import { toastApiError } from './toast-api-error';
import { toastUnreportedError } from './toast-unreported-error';
import { ReportableError } from '@/utils/errors/reportable-error';
import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./toast-api-error', () => ({ toastApiError: vi.fn() }));

beforeEach(() => {
  vi.mocked(toastApiError).mockClear();
});

describe('toastUnreportedError', () => {
  it('leaves a failed request to the API client', () => {
    toastUnreportedError(new AxiosError('Request failed', '500'));

    expect(toastApiError).not.toHaveBeenCalled();
  });

  it('leaves an error wrapping a failed request to the API client', () => {
    const request = new AxiosError('Request failed with status code 403', '403');

    toastUnreportedError(new Error("Request failed. The offer wasn't saved.", { cause: request }));

    expect(toastApiError).not.toHaveBeenCalled();
  });

  it('toasts a reportable error even when it wraps a failed request', () => {
    const request = new AxiosError('Request failed with status code 403', '403');
    const error = new ReportableError(
      "The offer wasn't saved, and these couldn't be deleted again: offer-1.",
      { cause: request }
    );

    toastUnreportedError(error);

    expect(toastApiError).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('toasts an error that never reached the API client', () => {
    const error = new Error('The draft changed or was discarded meanwhile.');

    toastUnreportedError(error);

    expect(toastApiError).toHaveBeenCalledExactlyOnceWith(error);
  });
});
