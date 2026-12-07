import { getAuthErrorRedirectUrl } from './auth-error-redirect';
import { onResponseError } from './axios.client';
import { toastApiError } from '@/components/error/toast-api-error';
import { toast } from '@datum-cloud/datum-ui/toast';
import { AxiosError, AxiosHeaders, CanceledError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@datum-cloud/datum-ui/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/utils/logger', () => ({
  logger: { error: vi.fn(), debug: vi.fn() },
  captureApiError: vi.fn(),
}));
vi.mock('@/components/error/toast-api-error', () => ({ toastApiError: vi.fn() }));
vi.mock('./auth-error-redirect', () => ({ getAuthErrorRedirectUrl: vi.fn(() => undefined) }));

const failed = (
  skipErrorToast?: boolean,
  data: unknown = { message: 'spec.quantity: Invalid value' }
) =>
  new AxiosError(
    'request failed',
    '422',
    { headers: new AxiosHeaders(), skipErrorToast },
    undefined,
    {
      status: 422,
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data,
    }
  );

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toastApiError).mockClear();
  vi.mocked(getAuthErrorRedirectUrl).mockReturnValue(null);
  vi.stubGlobal('window', { location: { href: 'http://localhost/' } });
});

describe('onResponseError', () => {
  it('shows one explained toast for a failed request', async () => {
    const forbidden = failed(false, {
      kind: 'Status',
      message: 'offers.billing.miloapis.com is forbidden',
      reason: 'Forbidden',
      details: { group: 'billing.miloapis.com' },
      code: 403,
    });

    await expect(onResponseError(forbidden)).rejects.toBeInstanceOf(AxiosError);

    expect(toastApiError).toHaveBeenCalledOnce();
    expect(toastApiError).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'Forbidden',
        message: 'offers.billing.miloapis.com is forbidden',
      })
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('explains a staff-portal { error } body', async () => {
    await expect(
      onResponseError(failed(false, { error: 'Offer has no prices' }))
    ).rejects.toBeInstanceOf(AxiosError);

    expect(toastApiError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Offer has no prices' })
    );
  });

  it('toasts a network failure', async () => {
    const offline = new AxiosError('Network Error', 'ERR_NETWORK', {
      headers: new AxiosHeaders(),
    });

    await expect(onResponseError(offline)).rejects.toBeInstanceOf(AxiosError);

    expect(toastApiError).toHaveBeenCalledOnce();
    expect(toastApiError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Network Error' })
    );
  });

  it('leaves the toast to a caller that shows its own errors', async () => {
    await expect(onResponseError(failed(true))).rejects.toBeInstanceOf(AxiosError);
    expect(toastApiError).not.toHaveBeenCalled();
  });

  it('shows no toast for a cancelled request', async () => {
    await expect(
      onResponseError(new CanceledError('canceled') as AxiosError)
    ).rejects.toBeDefined();
    expect(toastApiError).not.toHaveBeenCalled();
  });

  it('shows no toast when the auth redirect fires', async () => {
    vi.mocked(getAuthErrorRedirectUrl).mockReturnValue('/auth/reauth');

    await expect(onResponseError(failed())).rejects.toBeInstanceOf(AxiosError);

    expect(window.location.href).toBe('/auth/reauth');
    expect(toastApiError).not.toHaveBeenCalled();
  });
});
