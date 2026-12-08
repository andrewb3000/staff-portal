import { resolveBillingAccountForUsageScope } from './usage.server';
import {
  listBillingMiloapisComV1Alpha1NamespacedBillingAccount as listAccounts,
  listBillingMiloapisComV1Alpha1NamespacedBillingAccountBinding as listBindings,
  readBillingMiloapisComV1Alpha1NamespacedBillingAccount as readAccount,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/config/env.server', () => ({ env: {} }));
vi.mock('@/resources/request/client/apis/control-plane', () => ({
  getOrgControlPlaneBaseURL: () => 'https://control-plane.test',
}));
vi.mock('@openapi/billing.miloapis.com/v1alpha1', () => ({
  listBillingMiloapisComV1Alpha1NamespacedBillingAccount: vi.fn(),
  listBillingMiloapisComV1Alpha1NamespacedBillingAccountBinding: vi.fn(),
  readBillingMiloapisComV1Alpha1NamespacedBillingAccount: vi.fn(),
}));
vi.mock('@openapi/usage.billing.miloapis.com/v1alpha1', () => ({
  createUsageBillingMiloapisComV1Alpha1UsageQuery: vi.fn(),
}));

const unavailable = new Error('Request failed with status code 503');
const items = (list: unknown[]) => ({ data: { items: list } }) as never;

describe('resolveBillingAccountForUsageScope', () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the organization's Ready account", async () => {
    vi.mocked(listAccounts).mockResolvedValue(
      items([{ metadata: { name: 'acme-billing', uid: 'u1' }, status: { phase: 'Ready' } }])
    );

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'all')).resolves.toMatchObject(
      { name: 'acme-billing' }
    );
  });

  it('gives no account when the organization has none', async () => {
    vi.mocked(listAccounts).mockResolvedValue(items([]));

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'all')).resolves.toBeNull();
  });

  it("fails when the organization's accounts can't be listed", async () => {
    vi.mocked(listAccounts).mockRejectedValue(unavailable);

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'all')).rejects.toBe(
      unavailable
    );
  });

  it("fails when a project's bindings can't be listed", async () => {
    vi.mocked(listBindings).mockRejectedValue(unavailable);

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'proj-a')).rejects.toBe(
      unavailable
    );
  });

  it("fails when the project's bound account can't be read", async () => {
    vi.mocked(listBindings).mockResolvedValue(
      items([
        { spec: { projectRef: { name: 'proj-a' }, billingAccountRef: { name: 'acme-billing' } } },
      ])
    );
    vi.mocked(readAccount).mockRejectedValue(unavailable);

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'proj-a')).rejects.toBe(
      unavailable
    );
  });

  it('gives no account when the project is bound to none', async () => {
    vi.mocked(listBindings).mockResolvedValue(items([]));

    await expect(resolveBillingAccountForUsageScope('acme', 'token', 'proj-a')).resolves.toBeNull();
  });
});
