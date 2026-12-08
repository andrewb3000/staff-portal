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
  /** An included pricing can't be found, and nothing saved says what its charge type is. */
  | 'unresolved-pricings';

export type OfferSavePlan =
  | {
      ready: false;
      blocker: OfferSaveBlocker;
      /** The pricings an 'unresolved-pricings' save waits on; empty for any other blocker. */
      blocking: string[];
    }
  | {
      ready: true;
      spec: {
        chargeTypes: ChargeType[];
        discount?: OfferDiscount;
        servicePricingRefs: OfferServicePricingRef[];
      };
      /** Included pricings that can't be found, whose types the saved charge types cover. */
      unresolved: string[];
    };

/** The Offer being edited, as it was last saved. */
export type SavedOfferItems = {
  chargeTypes: ChargeType[];
  servicePricingNames: string[];
};

const blocked = (blocker: OfferSaveBlocker, blocking: string[] = []): OfferSavePlan => ({
  ready: false,
  blocker,
  blocking,
});

/**
 * What saving an Offer's items would send, or why it can't be saved.
 *
 * The Offer's charge types are read from the catalog, so nothing is saved
 * until the catalog has loaded. An included pricing the catalog doesn't
 * have (deleted since, or dropped by a refresh) has an unknown type, and
 * its ref is never sent with charge types that might not cover it:
 *
 * - One the Offer was last saved with is covered by the charge types it was
 *   saved with, so those are kept as well as the types that do resolve.
 * - Any other one blocks the save until it resolves or staff remove it. That
 *   is every unresolved pricing on a new Offer, which has nothing saved.
 */
export function planOfferSave({
  items,
  pricings,
  catalogReady,
  saved,
}: {
  items: OfferItemsFormValues;
  /** Every pricing loaded, to read charge types from. */
  pricings: ComMiloapisBillingV1Alpha1ServicePricing[];
  /** Whether the pricing list has loaded without an error. */
  catalogReady: boolean;
  /** The Offer being edited as last saved; unset for a new one. */
  saved?: SavedOfferItems;
}): OfferSavePlan {
  if (!catalogReady) return blocked('catalog-unavailable');
  if (items.servicePricingNames.length === 0) return blocked('no-pricings');
  if (!isOfferDiscountFormValid(items.discounts, items.servicePricingNames)) {
    return blocked('invalid-discounts');
  }

  const typed = new Set(
    pricings.filter((pricing) => pricing.spec?.chargeType).map((pricing) => pricing.metadata?.name)
  );
  const unresolved = items.servicePricingNames.filter((name) => !typed.has(name));
  // The saved charge types only vouch for pricings the Offer was saved with.
  const savedTypes = saved?.chargeTypes ?? [];
  const covered = new Set(savedTypes.length > 0 ? saved?.servicePricingNames : []);
  const blocking = unresolved.filter((name) => !covered.has(name));
  if (blocking.length > 0) return blocked('unresolved-pricings', blocking);

  const present = new Set<ChargeType>([
    ...chargeTypesForPricings(pricings, items.servicePricingNames),
    ...(unresolved.length > 0 ? savedTypes : []),
  ]);

  return {
    ready: true,
    spec: {
      chargeTypes: CHARGE_TYPE_ORDER.filter((type) => present.has(type)),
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
