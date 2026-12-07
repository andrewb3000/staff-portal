import { toastApiError } from './toast-api-error';
import { toast } from '@datum-cloud/datum-ui/toast';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@datum-cloud/datum-ui/toast', () => ({ toast: { error: vi.fn(() => 'toast-1') } }));
vi.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

type ToastOptions = { id?: string | number; onDismiss?: () => void; description: ReactElement };
type BodyProps = { message?: string; detail?: string; onOpenChange: (open: boolean) => void };

const RAW_DENIAL =
  'offers.billing.miloapis.com is forbidden: User "u" cannot create resource "offers" in API group "billing.miloapis.com" at the cluster scope';

const billingDenial = () => ({
  message: RAW_DENIAL,
  status: 403,
  reason: 'Forbidden',
  details: { group: 'billing.miloapis.com', kind: 'offers' },
});

const lastCall = () => {
  const calls = vi.mocked(toast.error).mock.calls;
  const [title, options] = calls[calls.length - 1];
  return { title, options: options as unknown as ToastOptions };
};

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
});

describe('toastApiError', () => {
  it('names the product area and keeps the raw text behind the details', () => {
    toastApiError(billingDenial());

    const { title, options } = lastCall();
    expect(title).toContain('Billing');
    expect((options.description.props as BodyProps).detail).toBe(RAW_DENIAL);
  });

  it('updates the same toast when the details toggle', () => {
    toastApiError(billingDenial());
    (lastCall().options.description.props as BodyProps).onOpenChange(true);

    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(lastCall().options.id).toBe('toast-1');
  });

  it('does not bring back a toast that was dismissed', () => {
    toastApiError(billingDenial());
    const { options } = lastCall();
    options.onDismiss?.();
    (options.description.props as BodyProps).onOpenChange(true);

    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});
