import { isPlatformManagedGrant } from './useFeatureFlagToggle';
import type { ComMiloapisQuotaV1Alpha1ResourceGrant } from '@openapi/quota.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const FLAG = 'billing.miloapis.com/multi-billing-accounts';

const grant = (
  name: string,
  managers: string[],
  labels?: Record<string, string>
): ComMiloapisQuotaV1Alpha1ResourceGrant =>
  ({
    metadata: {
      name,
      namespace: 'organization-acme',
      labels,
      managedFields: managers.map((manager) => ({ manager })),
    },
    spec: {
      consumerRef: { kind: 'Organization', name: 'acme' },
      allowances: [{ resourceType: FLAG, buckets: [{ amount: 1 }] }],
    },
  }) as unknown as ComMiloapisQuotaV1Alpha1ResourceGrant;

describe('isPlatformManagedGrant', () => {
  it('leaves flags turned on from this portal editable', () => {
    // Shaped like staging's three flag grants: made from the browser before
    // the portal set a field manager.
    expect(isPlatformManagedGrant(grant('resource-grant-v7glh', ['Mozilla', 'milo']))).toBe(false);
    expect(isPlatformManagedGrant(grant('resource-grant-x', ['datum-staff-portal']))).toBe(false);
  });

  it('locks flags granted by the platform or GitOps, with or without a managed-by label', () => {
    expect(isPlatformManagedGrant(grant('default-feature-acme', ['milo']))).toBe(true);
    expect(isPlatformManagedGrant(grant('acme-flags', ['kustomize-controller', 'milo']))).toBe(
      true
    );
  });

  it('goes by who manages the grant, not by its label', () => {
    const labelledButPortalMade = grant('resource-grant-y', ['datum-staff-portal'], {
      'app.kubernetes.io/managed-by': 'milo',
    });
    expect(isPlatformManagedGrant(labelledButPortalMade)).toBe(false);
  });
});
