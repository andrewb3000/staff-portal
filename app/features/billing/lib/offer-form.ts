import {
  offerDiscountFormFromSpec,
  withoutOverride,
  type OfferDiscountFormValues,
} from './offer-discounts';
import type {
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';

type OfferSpec = NonNullable<ComMiloapisBillingV1Alpha1Offer['spec']>;
type ChargeType = OfferSpec['chargeTypes'][number];

/** Every charge type, in the order an Offer lists them. */
const CHARGE_TYPE_ORDER: ChargeType[] = ['Usage', 'OneTime', 'Recurring'];

/** What staff pick for a Draft Offer: its services and their discounts. */
export type OfferItemsFormValues = {
  servicePricingNames: string[];
  discounts: OfferDiscountFormValues;
};

export const emptyOfferItemsForm: OfferItemsFormValues = {
  servicePricingNames: [],
  discounts: { general: '', overrides: {} },
};

/**
 * An Offer's items for the form. Services no longer in the catalog are left
 * out, along with their discount overrides, so the form only sends what
 * staff can see.
 */
export function offerItemsFormFromSpec(
  spec: OfferSpec | undefined,
  availableNames: ReadonlySet<string>
): OfferItemsFormValues {
  const discounts = offerDiscountFormFromSpec(spec);
  return {
    servicePricingNames: (spec?.servicePricingRefs ?? [])
      .map((ref) => ref.name)
      .filter((name) => availableNames.has(name)),
    discounts: {
      general: discounts.general,
      overrides: Object.fromEntries(
        Object.entries(discounts.overrides).filter(([name]) => availableNames.has(name))
      ),
    },
  };
}

/**
 * The items with some services ticked or unticked. Ticked ones are added
 * after what's already there; an unticked one loses its discount override.
 */
export function withPricingsSelected(
  items: OfferItemsFormValues,
  names: string[],
  selected: boolean
): OfferItemsFormValues {
  if (selected) {
    const current = new Set(items.servicePricingNames);
    return {
      ...items,
      servicePricingNames: [
        ...items.servicePricingNames,
        ...names.filter((name) => !current.has(name)),
      ],
    };
  }
  const removed = new Set(names);
  return {
    servicePricingNames: items.servicePricingNames.filter((name) => !removed.has(name)),
    discounts: names.reduce(withoutOverride, items.discounts),
  };
}

/**
 * An Offer's charge types: every type among the services it includes, which
 * is what the Offer API asks spec.chargeTypes to list.
 */
export function chargeTypesForPricings(
  pricings: ComMiloapisBillingV1Alpha1ServicePricing[],
  selectedNames: string[]
): ChargeType[] {
  const selected = new Set(selectedNames);
  const present = new Set(
    pricings
      .filter((pricing) => selected.has(pricing.metadata?.name ?? ''))
      .map((pricing) => pricing.spec?.chargeType)
  );
  return CHARGE_TYPE_ORDER.filter((type) => present.has(type));
}
