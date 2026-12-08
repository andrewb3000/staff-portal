import {
  chargeTypesForPricings,
  emptyOfferItemsForm,
  offerItemsFormFromSpec,
  withPricingsSelected,
  type OfferItemsFormValues,
} from './offer-form';
import type { ComMiloapisBillingV1Alpha1ServicePricing } from '@openapi/billing.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

describe('offerItemsFormFromSpec', () => {
  it('copies services and discounts', () => {
    expect(
      offerItemsFormFromSpec(
        {
          launchStage: 'GA',
          chargeTypes: ['Usage', 'Recurring'],
          discount: { percentage: 10 },
          servicePricingRefs: [
            { name: 'compute-cpu', namespace: 'milo-system', discount: { percentage: 25 } },
            { name: 'object-storage', namespace: 'milo-system' },
          ],
        },
        new Set(['compute-cpu', 'object-storage'])
      )
    ).toEqual({
      servicePricingNames: ['compute-cpu', 'object-storage'],
      discounts: { general: '10', overrides: { 'compute-cpu': '25' } },
    });
  });

  it('leaves out services no longer in the catalog, with their overrides', () => {
    expect(
      offerItemsFormFromSpec(
        {
          launchStage: 'GA',
          chargeTypes: ['Usage'],
          servicePricingRefs: [
            { name: 'retired', discount: { percentage: 50 } },
            { name: 'compute-cpu' },
          ],
        },
        new Set(['compute-cpu'])
      )
    ).toEqual({
      servicePricingNames: ['compute-cpu'],
      discounts: { general: '', overrides: {} },
    });
  });

  it('returns no items for a missing spec', () => {
    expect(offerItemsFormFromSpec(undefined, new Set(['compute-cpu']))).toEqual(
      emptyOfferItemsForm
    );
  });
});

describe('withPricingsSelected', () => {
  const items: OfferItemsFormValues = {
    servicePricingNames: ['compute-cpu', 'object-storage'],
    discounts: { general: '10', overrides: { 'compute-cpu': '25', 'object-storage': '5' } },
  };

  it('adds ticked services once, after the ones already there', () => {
    expect(withPricingsSelected(items, ['object-storage', 'alb-requests'], true)).toEqual({
      ...items,
      servicePricingNames: ['compute-cpu', 'object-storage', 'alb-requests'],
    });
  });

  it('removes unticked services and their overrides', () => {
    expect(withPricingsSelected(items, ['compute-cpu', 'alb-requests'], false)).toEqual({
      servicePricingNames: ['object-storage'],
      discounts: { general: '10', overrides: { 'object-storage': '5' } },
    });
  });
});

describe('chargeTypesForPricings', () => {
  const pricing = (
    name: string,
    chargeType: 'Usage' | 'OneTime' | 'Recurring'
  ): ComMiloapisBillingV1Alpha1ServicePricing =>
    ({ metadata: { name }, spec: { chargeType } }) as ComMiloapisBillingV1Alpha1ServicePricing;
  const pricings = [
    pricing('rack', 'Recurring'),
    pricing('setup', 'OneTime'),
    pricing('compute-cpu', 'Usage'),
    pricing('compute-memory', 'Usage'),
  ];

  it('lists each type among the selected services once, in the API order', () => {
    expect(chargeTypesForPricings(pricings, ['rack', 'compute-memory', 'compute-cpu'])).toEqual([
      'Usage',
      'Recurring',
    ]);
  });

  it('ignores services that are not in the catalog', () => {
    expect(chargeTypesForPricings(pricings, ['retired', 'setup'])).toEqual(['OneTime']);
  });

  it('lists nothing when no service is selected', () => {
    expect(chargeTypesForPricings(pricings, [])).toEqual([]);
  });
});
