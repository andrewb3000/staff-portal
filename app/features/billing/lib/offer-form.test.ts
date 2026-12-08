import {
  chargeTypesForPricings,
  emptyOfferItemsForm,
  offerItemsFormFromSpec,
  planOfferSave,
  withPricingsSelected,
  type OfferItemsFormValues,
  type SavedOfferItems,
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

const pricing = (
  name: string,
  chargeType: 'Usage' | 'OneTime' | 'Recurring'
): ComMiloapisBillingV1Alpha1ServicePricing =>
  ({ metadata: { name }, spec: { chargeType } }) as ComMiloapisBillingV1Alpha1ServicePricing;

describe('chargeTypesForPricings', () => {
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

describe('planOfferSave', () => {
  const catalog = [
    pricing('rack', 'Recurring'),
    pricing('setup', 'OneTime'),
    pricing('compute-cpu', 'Usage'),
  ];
  const without = (name: string) => catalog.filter((item) => item.metadata?.name !== name);
  // A draft saved with a recurring fee and usage, the fee at its own discount.
  const draft: OfferItemsFormValues = {
    servicePricingNames: ['rack', 'compute-cpu'],
    discounts: { general: '10', overrides: { rack: '25' } },
  };
  const saved: SavedOfferItems = {
    chargeTypes: ['Usage', 'Recurring'],
    servicePricingNames: ['rack', 'compute-cpu'],
  };

  it('sends the charge types of what is included, with its refs and discounts', () => {
    expect(planOfferSave({ items: draft, pricings: catalog, catalogReady: true })).toEqual({
      ready: true,
      unresolved: [],
      spec: {
        chargeTypes: ['Usage', 'Recurring'],
        discount: { percentage: 10 },
        servicePricingRefs: [
          { name: 'rack', namespace: 'milo-system', discount: { percentage: 25 } },
          { name: 'compute-cpu', namespace: 'milo-system' },
        ],
      },
    });
  });

  it('drops a saved charge type once nothing included has it', () => {
    const plan = planOfferSave({
      items: { ...draft, servicePricingNames: ['compute-cpu'] },
      pricings: catalog,
      catalogReady: true,
      saved,
    });
    expect(plan).toMatchObject({ ready: true, unresolved: [], spec: { chargeTypes: ['Usage'] } });
  });

  // A discount-only edit must not send the draft's refs with no charge types.
  it.each([
    ['still loading', []],
    ['failed to load, with an earlier list still held', catalog],
  ])('saves nothing while the catalog is unavailable: %s', (_case, pricings) => {
    expect(planOfferSave({ items: draft, pricings, catalogReady: false, saved })).toEqual({
      ready: false,
      blocker: 'catalog-unavailable',
      blocking: [],
    });
  });

  it('keeps the saved charge types while the catalog is missing a pricing the draft was saved with', () => {
    const plan = planOfferSave({
      items: draft,
      pricings: without('rack'),
      catalogReady: true,
      saved,
    });
    expect(plan).toMatchObject({
      ready: true,
      unresolved: ['rack'],
      spec: {
        chargeTypes: ['Usage', 'Recurring'],
        servicePricingRefs: [
          { name: 'rack', namespace: 'milo-system', discount: { percentage: 25 } },
          { name: 'compute-cpu', namespace: 'milo-system' },
        ],
      },
    });
  });

  it('adds a newly ticked type to the saved ones while a saved pricing is unresolved', () => {
    const plan = planOfferSave({
      items: { ...draft, servicePricingNames: ['rack', 'compute-cpu', 'setup'] },
      pricings: without('rack'),
      catalogReady: true,
      saved,
    });
    expect(plan).toMatchObject({
      ready: true,
      unresolved: ['rack'],
      spec: { chargeTypes: ['Usage', 'OneTime', 'Recurring'] },
    });
  });

  // On Create nothing is saved, so the resolved pricing's Usage must not
  // stand in for the unresolved one's type.
  it('saves nothing for a new Offer with a resolved and an unresolved pricing', () => {
    expect(
      planOfferSave({
        items: { ...draft, servicePricingNames: ['compute-cpu', 'rack'] },
        // A catalog refresh dropped the recurring fee after it was ticked.
        pricings: without('rack'),
        catalogReady: true,
      })
    ).toEqual({ ready: false, blocker: 'unresolved-pricings', blocking: ['rack'] });
  });

  it('saves nothing when a pricing ticked since the last save is unresolved', () => {
    expect(
      planOfferSave({
        items: { ...draft, servicePricingNames: ['rack', 'compute-cpu', 'setup'] },
        pricings: without('setup'),
        catalogReady: true,
        saved,
      })
    ).toEqual({ ready: false, blocker: 'unresolved-pricings', blocking: ['setup'] });
  });

  it('saves nothing when a saved pricing is unresolved and no charge types were saved', () => {
    expect(
      planOfferSave({
        items: draft,
        pricings: without('rack'),
        catalogReady: true,
        saved: { ...saved, chargeTypes: [] },
      })
    ).toEqual({ ready: false, blocker: 'unresolved-pricings', blocking: ['rack'] });
  });

  it('saves nothing without a pricing, or with an invalid discount', () => {
    expect(
      planOfferSave({ items: emptyOfferItemsForm, pricings: catalog, catalogReady: true })
    ).toEqual({ ready: false, blocker: 'no-pricings', blocking: [] });
    expect(
      planOfferSave({
        items: { ...draft, discounts: { general: '150', overrides: {} } },
        pricings: catalog,
        catalogReady: true,
      })
    ).toEqual({ ready: false, blocker: 'invalid-discounts', blocking: [] });
  });
});
