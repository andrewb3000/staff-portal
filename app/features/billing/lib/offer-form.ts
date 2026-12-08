import { DEFAULT_SERVICE_PRICING_NAMESPACE } from '../utils';
import {
  buildOfferDiscountSpec,
  isOfferDiscountFormValid,
  offerDiscountFormFromSpec,
  withoutOverride,
  type OfferDiscount,
  type OfferDiscountFormValues,
  type OfferServicePricingRef,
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

/** Why an Offer's items can't be saved yet. */
export type OfferSaveBlocker =
  /** The pricing catalog is loading or failed to load, so charge types can't be read from it. */
  | 'catalog-unavailable'
  | 'no-pricings'
  | 'invalid-discounts'
  /** No included pricing's charge type is known, and the Offer has none saved to keep. */
  | 'unknown-charge-types';

export type OfferSavePlan =
  | { ready: false; blocker: OfferSaveBlocker }
  | {
      ready: true;
      spec: {
        chargeTypes: ChargeType[];
        discount?: OfferDiscount;
        servicePricingRefs: OfferServicePricingRef[];
      };
      /** Included pricings the loaded catalog doesn't have, so their charge types are unknown. */
      unresolved: string[];
    };

/**
 * What saving an Offer's items would send, or why it can't be saved.
 *
 * The Offer's charge types are read from the catalog, so nothing is saved
 * until the catalog has loaded. An included pricing the catalog doesn't
 * have (deleted since, or the list was cut short) has an unknown type:
 * while there is one, the charge types the Offer was last saved with are
 * kept as well, rather than dropped because they can't be confirmed.
 */
export function planOfferSave({
  items,
  pricings,
  catalogReady,
  savedChargeTypes = [],
}: {
  items: OfferItemsFormValues;
  /** Every pricing loaded, to read charge types from. */
  pricings: ComMiloapisBillingV1Alpha1ServicePricing[];
  /** Whether the pricing list has loaded without an error. */
  catalogReady: boolean;
  /** The charge types on the Offer being edited; none for a new one. */
  savedChargeTypes?: ChargeType[];
}): OfferSavePlan {
  if (!catalogReady) return { ready: false, blocker: 'catalog-unavailable' };
  if (items.servicePricingNames.length === 0) return { ready: false, blocker: 'no-pricings' };
  if (!isOfferDiscountFormValid(items.discounts, items.servicePricingNames)) {
    return { ready: false, blocker: 'invalid-discounts' };
  }

  const typed = new Set(
    pricings.filter((pricing) => pricing.spec?.chargeType).map((pricing) => pricing.metadata?.name)
  );
  const unresolved = items.servicePricingNames.filter((name) => !typed.has(name));
  const present = new Set<ChargeType>([
    ...chargeTypesForPricings(pricings, items.servicePricingNames),
    ...(unresolved.length > 0 ? savedChargeTypes : []),
  ]);
  const chargeTypes = CHARGE_TYPE_ORDER.filter((type) => present.has(type));
  if (chargeTypes.length === 0) return { ready: false, blocker: 'unknown-charge-types' };

  return {
    ready: true,
    spec: {
      chargeTypes,
      ...buildOfferDiscountSpec(
        items.discounts,
        items.servicePricingNames.map((name) => ({
          name,
          namespace: DEFAULT_SERVICE_PRICING_NAMESPACE,
        }))
      ),
    },
    unresolved,
  };
}
