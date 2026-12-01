import { grantableResources, isNamedUnit, toBaseAmount } from './quota-registrations';
import type { ComMiloapisQuotaV1Alpha1ResourceRegistration } from '@openapi/quota.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const registration = (
  resourceType: string,
  kind: 'Organization' | 'Project',
  options: {
    displayName?: string;
    type?: string;
    labels?: Record<string, string>;
    unitConversionFactor?: number;
    displayUnit?: string;
  } = {}
): ComMiloapisQuotaV1Alpha1ResourceRegistration =>
  ({
    metadata: {
      name: resourceType.replace(/\W/g, '-'),
      labels: options.labels,
      annotations: options.displayName
        ? { 'kubernetes.io/display-name': options.displayName }
        : undefined,
    },
    spec: {
      resourceType,
      type: options.type ?? 'Entity',
      consumerType: { apiGroup: 'resourcemanager.miloapis.com', kind },
      description: `Limit for ${resourceType}`,
      baseUnit: 'unit',
      displayUnit: options.displayUnit ?? 'units',
      unitConversionFactor: options.unitConversionFactor ?? 1,
      claimingResources: [],
    },
  }) as unknown as ComMiloapisQuotaV1Alpha1ResourceRegistration;

// Shaped like staging's registrations.
const dnsZones = registration('dns.networking.miloapis.com/dnszones', 'Project', {
  displayName: 'DNS Zones',
  displayUnit: 'zones',
});
const connectors = registration('networking.datumapis.com/connectors', 'Project', {
  displayName: 'Connectors',
});
const projects = registration('resourcemanager.miloapis.com/projects', 'Organization', {
  displayName: 'Projects',
});
const multiBilling = registration('billing.miloapis.com/multi-billing-accounts', 'Organization', {
  displayName: 'Multi Billing Accounts',
  type: 'Feature',
  labels: { 'app.kubernetes.io/component': 'feature-flags' },
});
const all = [dnsZones, multiBilling, projects, connectors];

describe('grantableResources', () => {
  it("lists only the consumer's own kind, by name", () => {
    expect(grantableResources(all, 'Project').map((r) => r.displayName)).toEqual([
      'Connectors',
      'DNS Zones',
    ]);
  });

  it('leaves out feature flags, which have their own page', () => {
    expect(grantableResources(all, 'Organization').map((r) => r.resourceType)).toEqual([
      'resourcemanager.miloapis.com/projects',
    ]);
  });

  it('leaves out a Feature registration even without the feature-flag label', () => {
    const unlabelled = registration('example.com/feature', 'Organization', { type: 'Feature' });
    expect(grantableResources([unlabelled], 'Organization')).toEqual([]);
  });

  it('leaves out registrations the quota system marked inactive', () => {
    const inactive = {
      ...connectors,
      status: { conditions: [{ type: 'Active', status: 'False' }] },
    } as unknown as ComMiloapisQuotaV1Alpha1ResourceRegistration;
    const pending = { ...dnsZones, status: {} } as ComMiloapisQuotaV1Alpha1ResourceRegistration;
    expect(grantableResources([inactive, pending], 'Project').map((r) => r.displayName)).toEqual([
      'DNS Zones',
    ]);
  });

  it('carries what the form shows and what the grant needs', () => {
    expect(grantableResources([dnsZones], 'Project')[0]).toEqual({
      resourceType: 'dns.networking.miloapis.com/dnszones',
      displayName: 'DNS Zones',
      description: 'Limit for dns.networking.miloapis.com/dnszones',
      displayUnit: 'zones',
      unitConversionFactor: 1,
      consumerType: { apiGroup: 'resourcemanager.miloapis.com', kind: 'Project' },
    });
  });

  it('falls back to the resource type when there is no display name', () => {
    const bare = registration('example.com/widgets', 'Project');
    expect(grantableResources([bare], 'Project')[0].displayName).toBe('example.com/widgets');
  });
});

describe('isNamedUnit', () => {
  it('keeps named units and drops bare numbers', () => {
    // Staging's Billing Accounts registration uses "1" as its display unit.
    expect(['zones', 'GiB', '1', ' 10 '].map(isNamedUnit)).toEqual([true, true, false, false]);
  });
});

describe('toBaseAmount', () => {
  it('keeps the amount when display and base units match', () => {
    expect(toBaseAmount(5, grantableResources([dnsZones], 'Project')[0])).toBe(5);
  });

  it('converts display units to base units', () => {
    const memory = registration('compute.example.com/memory', 'Project', {
      displayUnit: 'GiB',
      unitConversionFactor: 1024,
    });
    expect(toBaseAmount(2, grantableResources([memory], 'Project')[0])).toBe(2048);
  });
});
