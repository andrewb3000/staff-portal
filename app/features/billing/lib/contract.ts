import type { ServicePeriod } from './charges';
import type { PaymentTermsInput } from '@/modules/billing/billing-cycle';
import type {
  ComMiloapisBillingV1Alpha1BillingEntitlement,
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';

/**
 * Contracts: a negotiated set fee, a one-time setup fee and a monthly charge,
 * billed from a start date set on the account's BillingEntitlement. See
 * milo-os/billing docs/enhancements/contract-billing.md.
 */

type OfferSpec = NonNullable<ComMiloapisBillingV1Alpha1Offer['spec']>;
type ServicePricingRef = NonNullable<OfferSpec['servicePricingRefs']>[number];
type ChargeType = NonNullable<OfferSpec['chargeTypes']>[number];

/** How often a recurring fee is charged: its pricing's interval. */
export type FeeInterval = 'monthly' | 'quarterly' | 'annual';

/**
 * When a recurring fee is invoiced: at the start of each of its periods, or
 * at the end with that period's usage. It's a term of the contract, on the
 * Offer's reference, not of the price.
 */
export type FeeBillingTiming = 'InAdvance' | 'InArrears';

/** What new contract fees are billed: in arrears, unless staff choose in advance. */
export const DEFAULT_FEE_BILLING_TIMING: FeeBillingTiming = 'InArrears';

/** The most periods a fee can run for, as billing allows. */
export const MAX_FEE_PERIODS = 1200;

/** Renewals as typed ("36"), as a number of periods, or undefined for no end. */
export const parsePeriods = (value: string | undefined): number | undefined => {
  const n = Number.parseInt((value ?? '').trim(), 10);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** How many months one period of a recurring fee is. */
export const intervalMonths = (interval: FeeInterval | undefined) =>
  interval === 'quarterly' ? 3 : interval === 'annual' ? 12 : 1;

/** Contract fees are USD only, like every ServicePricing. */
export const CONTRACT_CURRENCY = 'USD';

/** How far ahead billing lets a contract start (its MaxContractLeadTime). */
export const MAX_CONTRACT_LEAD_DAYS = 366;

/**
 * How many days back billing lets a contract start, counted from midnight
 * UTC today. The billing provider charges it from its start anyway.
 */
export const MAX_CONTRACT_BACKDATE_DAYS = 31;

/** A discount as typed ("25"), as the whole percent an Offer ref takes, or undefined for none. */
export const parseDiscount = (value: string): number | undefined => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** A ref's discount as the form shows it: "25", or empty for none. */
export const discountText = (percentage?: number): string => (percentage ? String(percentage) : '');

/**
 * Set by openmeter-provider once the account is on its contract. From then
 * on a change of Offer amends the contract, from the next billing date.
 */
export const CONTRACT_STARTED_ANNOTATION = 'openmeter.miloapis.com/contractStartedAt';

/**
 * Labels on the Offers and ServicePricings the staff portal creates for a
 * contract: the account (and its organization) they're for. Such resources
 * are one customer's, so the catalog lists leave them out.
 */
export const CONTRACT_BILLING_ACCOUNT_LABEL = 'billing.miloapis.com/contract-billing-account';
export const CONTRACT_ORGANIZATION_LABEL = 'billing.miloapis.com/contract-organization';

/** Names of contract resources start with this, labelled or not. */
const CONTRACT_NAME_PREFIX = 'contract-';

/** Whether an Offer or ServicePricing was made for one account's contract. */
export const isContractResource = (resource: {
  metadata?: { name?: string; labels?: Record<string, string> };
}) =>
  Boolean(resource.metadata?.labels?.[CONTRACT_BILLING_ACCOUNT_LABEL]) ||
  (resource.metadata?.name ?? '').startsWith(CONTRACT_NAME_PREFIX);

/**
 * A draft contract is its Offer left at launchStage Draft, with the contract
 * labels and, for a new contract, its start date here (midnight UTC, RFC
 * 3339). It isn't on the entitlement until it's published.
 */
export const CONTRACT_STARTS_AT_ANNOTATION = 'billing.miloapis.com/contract-starts-at';

/** A new draft contract's billing day, when it isn't its start day. */
export const CONTRACT_BILLING_DAY_ANNOTATION = 'billing.miloapis.com/contract-billing-day';

/** A new draft contract's own day of the month, when it bills on one (DayOfMonth). */
export const CONTRACT_BILLING_DAY_OF_MONTH_ANNOTATION =
  'billing.miloapis.com/contract-billing-day-of-month';

/**
 * The day of the month a contract bills on: the day it starts, so every
 * period is whole, or the account's invoice day or a day of its own
 * (DayOfMonth), with the first period prorated.
 */
export type ContractBillingDay = 'StartDate' | 'InvoiceDay' | 'DayOfMonth';

/** The latest day of the month a contract can bill on with DayOfMonth. */
export const MAX_BILLING_DAY_OF_MONTH = 28;

/** A contract's billing day, with its own day of the month for DayOfMonth. */
export interface ContractBillingDayChoice {
  billingDay: ContractBillingDay;
  /** 1 to 28, set only when billingDay is DayOfMonth. */
  billingDayOfMonth?: number;
}

/** Whether a day of the month is one a contract can bill on with DayOfMonth. */
export const isBillingDayOfMonth = (day: number | undefined): day is number =>
  Number.isInteger(day) && (day as number) >= 1 && (day as number) <= MAX_BILLING_DAY_OF_MONTH;

/**
 * A billing day as billing takes it: DayOfMonth only with a day it accepts,
 * else the start day.
 */
export const toBillingDayChoice = (
  billingDay: ContractBillingDay | undefined,
  billingDayOfMonth?: number
): ContractBillingDayChoice =>
  billingDay === 'DayOfMonth'
    ? isBillingDayOfMonth(billingDayOfMonth)
      ? { billingDay, billingDayOfMonth }
      : { billingDay: 'StartDate' }
    : { billingDay: billingDay === 'InvoiceDay' ? 'InvoiceDay' : 'StartDate' };

/** A draft contract's billing day. */
export const getDraftBillingDay = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): ContractBillingDayChoice => {
  const annotations = offer?.metadata?.annotations ?? {};
  return toBillingDayChoice(
    annotations[CONTRACT_BILLING_DAY_ANNOTATION] as ContractBillingDay | undefined,
    Number(annotations[CONTRACT_BILLING_DAY_OF_MONTH_ANNOTATION])
  );
};

/** The day of the month an account is invoiced on: its terms', or the 1st. */
export const accountInvoiceDay = (terms: { invoiceDayOfMonth?: number } | undefined) =>
  terms?.invoiceDayOfMonth && terms.invoiceDayOfMonth > 0 ? terms.invoiceDayOfMonth : 1;

/** Whether an Offer is a draft contract, not yet published. */
export const isContractDraft = (offer: ComMiloapisBillingV1Alpha1Offer | null | undefined) =>
  Boolean(offer) &&
  offer?.spec?.launchStage === 'Draft' &&
  Boolean(offer.metadata?.labels?.[CONTRACT_BILLING_ACCOUNT_LABEL]) &&
  !offer.metadata?.deletionTimestamp;

/** A draft contract's start date, if it has a valid one. */
export const getDraftStartsAt = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): Date | undefined => {
  const raw = offer?.metadata?.annotations?.[CONTRACT_STARTS_AT_ANNOTATION];
  const date = raw ? new Date(raw) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

/**
 * A draft Offer with the snapshot billing would write when it's published:
 * each ref's pricing, quantity, discount, timing, renewals and supply date. Drafts have no snapshot of their
 * own, and the contract's fees and the editor's rows are read from it. A ref
 * whose pricing isn't in `pricings` (deleted meanwhile) is left out.
 */
export const withDraftSnapshot = (
  offer: ComMiloapisBillingV1Alpha1Offer,
  pricings: ComMiloapisBillingV1Alpha1ServicePricing[]
): ComMiloapisBillingV1Alpha1Offer => {
  const byName = new Map(pricings.map((pricing) => [pricing.metadata?.name ?? '', pricing]));
  const servicePricings = (offer.spec?.servicePricingRefs ?? []).flatMap((ref) => {
    const spec = byName.get(ref.name)?.spec;
    if (!spec) return [];
    return [
      {
        name: ref.name,
        spec,
        ...(ref.quantity ? { quantity: ref.quantity } : {}),
        ...(ref.discount ? { discount: ref.discount } : {}),
        ...(ref.billingTiming ? { billingTiming: ref.billingTiming } : {}),
        ...(ref.periods ? { periods: ref.periods } : {}),
        ...(ref.servicePeriod ? { servicePeriod: ref.servicePeriod } : {}),
      },
    ];
  });
  return { ...offer, spec: { ...offer.spec, servicePricings } as OfferSpec };
};

/** Set by openmeter-provider while an amendment waits for the next billing date. */
export const OFFER_CHANGE_AT_ANNOTATION = 'openmeter.miloapis.com/offerChangeAt';

const SUBSCRIPTION_CONDITION = 'OpenMeterSubscriptionSynced';
const OFFER_CHANGE_SCHEDULED = 'OfferChangeScheduled';

/** Midnight UTC on the calendar day picked, whatever the browser's zone. */
export const contractStartFromDate = (date: Date): Date =>
  new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));

/**
 * The calendar day a UTC date falls on, as a local date, for date pickers,
 * which work in the browser's zone. The inverse of contractStartFromDate.
 */
export const localDateForUtcDay = (date: Date): Date =>
  new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/** Midnight UTC today. */
export const startOfUtcDay = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** The earliest day a contract set now can start: 31 days before today, UTC. */
export const earliestContractStart = (now: Date): Date =>
  new Date(startOfUtcDay(now).getTime() - MAX_CONTRACT_BACKDATE_DAYS * 24 * 60 * 60 * 1000);

/**
 * Why billing would refuse a contract starting then, or null. It must be no
 * more than 31 days ago and no more than a year ahead; startsAt is midnight
 * UTC.
 */
export const contractStartProblem = (startsAt: Date, now: Date): 'past' | 'too-far' | null => {
  if (startsAt < earliestContractStart(now)) return 'past';
  if (startsAt.getTime() > now.getTime() + MAX_CONTRACT_LEAD_DAYS * 24 * 60 * 60 * 1000) {
    return 'too-far';
  }
  return null;
};

export interface ContractState {
  startsAt: Date;
  /** The day it bills on: its start day, the account's invoice day, or its own. */
  billingDay?: ContractBillingDay;
  /** Its own day of the month, when billingDay is DayOfMonth. */
  billingDayOfMonth?: number;
  /** The contract has started, so a change of fees amends it. */
  started: boolean;
  /** When an amendment takes effect, while one is waiting. */
  changeAt?: Date;
}

/** The entitlement's contract, or null when it has none. */
export const getContractState = (
  entitlement: ComMiloapisBillingV1Alpha1BillingEntitlement | null | undefined,
  now: Date
): ContractState | null => {
  const raw = entitlement?.spec?.contract?.startsAt;
  if (!raw) return null;
  const startsAt = new Date(raw);
  const annotations = entitlement?.metadata?.annotations ?? {};
  const condition = entitlement?.status?.conditions?.find((c) => c.type === SUBSCRIPTION_CONDITION);
  const changeAtRaw = annotations[OFFER_CHANGE_AT_ANNOTATION];
  const changeAt =
    changeAtRaw && condition?.reason === OFFER_CHANGE_SCHEDULED ? new Date(changeAtRaw) : undefined;
  const { billingDay, billingDayOfMonth } = toBillingDayChoice(
    entitlement?.spec?.contract?.billingDay,
    entitlement?.spec?.contract?.billingDayOfMonth
  );
  return {
    startsAt,
    billingDay,
    ...(billingDayOfMonth ? { billingDayOfMonth } : {}),
    started: Boolean(annotations[CONTRACT_STARTED_ANNOTATION]) || startsAt <= now,
    changeAt: changeAt && !Number.isNaN(changeAt.getTime()) ? changeAt : undefined,
  };
};

/**
 * How an account without a contract is billed, as a contract would be: by
 * its entitlement's Offer, from when the entitlement was created, on the
 * account's invoice day (the 1st under the standard terms). Null for an
 * account on a contract (see getContractState), or without an entitlement.
 */
export const standardOfferState = (
  entitlement: ComMiloapisBillingV1Alpha1BillingEntitlement | null | undefined,
  now: Date
): ContractState | null => {
  if (!entitlement || entitlement.spec?.contract) return null;
  const created = new Date(entitlement.metadata?.creationTimestamp ?? '');
  if (Number.isNaN(created.getTime())) return null;
  const startsAt = startOfUtcDay(created);
  return { startsAt, billingDay: 'InvoiceDay', started: startsAt <= now };
};

/**
 * An account without an entitlement isn't billed. To show what it would be
 * on, its offer is read as if it were given one today.
 */
export const unbilledOfferState = (now: Date): ContractState => ({
  startsAt: startOfUtcDay(now),
  billingDay: 'InvoiceDay',
  started: false,
});

/** Why a draft can't be published as it is, so it needs editing first. */
export type DraftPublishProblem =
  'no-start' | 'start-passed' | 'start-too-far' | 'contract-exists' | 'one-time-after-start';

/**
 * Whether the account's draft can be published as it is, given its
 * entitlement now: a new contract needs a start date that billing accepts,
 * and a fee change made before the contract started can't charge one-time
 * fees once it has. A draft that sets up a contract (it has a start date)
 * can't be published once the account is on one.
 */
export const draftPublishProblem = (
  draft: ComMiloapisBillingV1Alpha1Offer,
  entitlement: ComMiloapisBillingV1Alpha1BillingEntitlement | null | undefined,
  now: Date
): DraftPublishProblem | null => {
  const contract = getContractState(entitlement, now);
  if (contract) {
    if (draft.metadata?.annotations?.[CONTRACT_STARTS_AT_ANNOTATION]) return 'contract-exists';
    if (contract.started && (draft.spec?.chargeTypes ?? []).includes('OneTime')) {
      return 'one-time-after-start';
    }
    return null;
  }
  const startsAt = getDraftStartsAt(draft);
  if (!startsAt) return 'no-start';
  const problem = contractStartProblem(startsAt, now);
  return problem === 'past' ? 'start-passed' : problem === 'too-far' ? 'start-too-far' : null;
};

export interface ContractFee {
  name: string;
  label: string;
  chargeType: 'OneTime' | 'Recurring';
  /** The unit amount: the fee charged is amount × quantity. */
  amount: number;
  /** How many of the fee the contract charges, 1 unless the Offer says. */
  quantity: number;
  /** What the amount is per (e.g. "port"), when the fee has a unit. */
  pricingUnit?: string;
  /** The product code finance tracks the fee by, if it has one. Internal: never on the invoice. */
  sku?: string;
  /** How the fee is taxed, if its pricing says; unset for the account's default. */
  tax?: { code?: string; taxable?: boolean };
  /** The service the fee is for, when it's for one. */
  serviceRef?: string;
  /** The list fee this is the customer's own amount for, if any. */
  basedOn?: string;
  /** Percent off the fee, if the Offer gives one. */
  discount?: number;
  /** How often a recurring fee is charged; unset for a one-time fee. */
  interval?: FeeInterval;
  /** When a recurring fee is invoiced; unset for a one-time fee. */
  billingTiming?: FeeBillingTiming;
  /** How many periods a recurring fee runs for; unset when it has no end. */
  periods?: number;
  /**
   * A one-time fee's supply date, such as an install date, which is its
   * invoice line's period; unset when it's the day the fee is charged.
   */
  servicePeriod?: ServicePeriod;
  /** What the fee is for, from its pricing, if it says. */
  description?: string;
}

/**
 * When a recurring fee in a snapshot is invoiced: as the snapshot says, or
 * in advance when it doesn't, as billing reads a fee from before the choice
 * existed or whose Offer didn't make it.
 */
export const snapshotBillingTiming = (snapshot: { billingTiming?: FeeBillingTiming }) =>
  snapshot.billingTiming ?? 'InAdvance';

/** An offer's fixed fees, setup fee first, from its pricing snapshots. */
export const getContractFees = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): ContractFee[] =>
  (offer?.spec?.servicePricings ?? [])
    .flatMap((snapshot): ContractFee[] => {
      const spec = snapshot.spec;
      if (spec?.chargeType !== 'OneTime' && spec?.chargeType !== 'Recurring') return [];
      const amount = Number.parseFloat(spec.amount ?? '');
      if (Number.isNaN(amount)) return [];
      return [
        {
          name: snapshot.name,
          label: spec.displayName || snapshot.name,
          chargeType: spec.chargeType,
          amount,
          quantity: snapshot.quantity && snapshot.quantity > 0 ? snapshot.quantity : 1,
          pricingUnit: spec.pricingUnit || undefined,
          sku: spec.sku || undefined,
          ...(spec.tax ? { tax: { ...spec.tax } } : {}),
          serviceRef: spec.serviceRef || undefined,
          basedOn: spec.basedOn || undefined,
          discount: snapshot.discount?.percentage || undefined,
          description: spec.description?.trim() || undefined,
          ...(spec.chargeType === 'OneTime' && snapshot.servicePeriod
            ? { servicePeriod: { ...snapshot.servicePeriod } }
            : {}),
          ...(spec.chargeType === 'Recurring'
            ? {
                interval: spec.interval ?? 'monthly',
                billingTiming: snapshotBillingTiming(snapshot),
                periods: snapshot.periods || undefined,
              }
            : {}),
        },
      ];
    })
    .sort((a, b) => (a.chargeType === b.chargeType ? 0 : a.chargeType === 'OneTime' ? -1 : 1));

/** Whether an offer bills usage as well as its fixed fees. */
export const offerBillsUsage = (offer: ComMiloapisBillingV1Alpha1Offer | null | undefined) =>
  (offer?.spec?.chargeTypes ?? []).includes('Usage');

/**
 * The refs of an offer's Usage pricings, with their per-service discounts,
 * for a contract that bills standard usage too.
 */
export const getUsagePricingRefs = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): ServicePricingRef[] => {
  const usage = new Set(
    (offer?.spec?.servicePricings ?? [])
      .filter((snapshot) => snapshot.spec?.chargeType === 'Usage')
      .map((snapshot) => snapshot.name)
  );
  return (offer?.spec?.servicePricingRefs ?? []).filter((ref) => usage.has(ref.name));
};

const slug = (value: string, max: number) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');

/** Most fees one contract can have, which keeps its pricing names short. */
export const MAX_CONTRACT_FEES = 20;

/**
 * Names for a contract's Offer, its fee pricings (`fee(0)` is the first
 * fee's) and the customer's own usage pricings (`usage(0)`). The timestamp
 * keeps them unique: pricings are immutable, so every change of fees gets
 * new ones, and an amendment gets a new Offer.
 */
export const contractResourceNames = (accountName: string, now: Date) => {
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  const offer = `${CONTRACT_NAME_PREFIX}${slug(accountName, 30) || 'account'}-${stamp}`;
  return {
    offer,
    fee: (index: number) => `${offer}-fee-${index + 1}`,
    usage: (index: number) => `${offer}-usage-${index + 1}`,
  };
};

export interface ContractOfferPlan {
  chargeTypes: ChargeType[];
  servicePricingRefs: ServicePricingRef[];
}

/** The charge types and pricing refs of a contract's Offer. */
export const contractOfferPlan = ({
  namespace,
  fees,
  usageRefs,
}: {
  namespace: string;
  /** The contract's fee pricings, in the order staff listed them. */
  fees: {
    name: string;
    chargeType: ContractFee['chargeType'];
    quantity?: number;
    discount?: number;
    /** A recurring fee's timing; it's always set, so it doesn't fall back to billing's default. */
    billingTiming?: FeeBillingTiming;
    /** How many periods a recurring fee runs for, when it has an end. */
    periods?: number;
    /** A one-time fee's supply date, when it isn't the day it's charged. */
    servicePeriod?: ServicePeriod;
  }[];
  usageRefs: ServicePricingRef[];
}): ContractOfferPlan => {
  const present = new Set<ChargeType>(fees.map((fee) => fee.chargeType));
  if (usageRefs.length > 0) present.add('Usage');
  return {
    chargeTypes: (['OneTime', 'Recurring', 'Usage'] as const).filter((type) => present.has(type)),
    servicePricingRefs: [
      ...fees.map((fee) => ({
        name: fee.name,
        namespace,
        ...(fee.quantity && fee.quantity > 1 ? { quantity: fee.quantity } : {}),
        ...(fee.discount ? { discount: { percentage: fee.discount } } : {}),
        ...(fee.chargeType === 'Recurring' && fee.billingTiming
          ? { billingTiming: fee.billingTiming }
          : {}),
        ...(fee.chargeType === 'Recurring' && fee.periods ? { periods: fee.periods } : {}),
        ...(fee.chargeType === 'OneTime' && fee.servicePeriod
          ? { servicePeriod: { start: fee.servicePeriod.start, end: fee.servicePeriod.end } }
          : {}),
      })),
      ...usageRefs,
    ],
  };
};

/** Round to cents, as billing does. */
const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Format an amount as the decimal string pricings carry, e.g. "1500.00". */
export const toPricingAmount = (amount: number) => cents(amount).toFixed(2);

/** Parse a staff-entered amount ("1,500.00", "$1500"), or NaN. */
export const parseAmount = (value: string | undefined): number => {
  const cleaned = (value ?? '').replace(/[\s,$£€]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return Number.NaN;
  return Number.parseFloat(cleaned);
};

type FeeAmount = {
  chargeType: ContractFee['chargeType'];
  /** The unit amount. */
  amount: number;
  /** How many of the fee are charged; 1 when unset. */
  quantity?: number;
  /** A recurring fee's interval; monthly when unset. */
  interval?: FeeInterval;
  /** A recurring fee's timing; in advance when unset, as billing reads it. */
  billingTiming?: FeeBillingTiming;
  /** How many periods a recurring fee runs for; unset for no end. */
  periods?: number;
};

const inAdvance = (fee: FeeAmount) =>
  fee.chargeType === 'OneTime' || (fee.billingTiming ?? 'InAdvance') === 'InAdvance';

/** What a fee charges: its amount times its quantity, in cents. */
export const feeTotal = (fee: FeeAmount) =>
  cents(fee.amount * (fee.quantity && fee.quantity > 0 ? fee.quantity : 1));

/**
 * What a fee charges after its discount, as billing works it out: the
 * total less the percentage, rounded to the cent.
 */
export const discountedFeeTotal = (fee: FeeAmount & { discount?: number }) => {
  const total = feeTotal(fee);
  return fee.discount ? cents((total * (100 - fee.discount)) / 100) : total;
};

const sumFees = (fees: FeeAmount[], keep: (fee: FeeAmount) => boolean) =>
  cents(
    fees
      .filter((fee) => keep(fee) && !Number.isNaN(fee.amount))
      .reduce((a, f) => a + feeTotal(f), 0)
  );

/** What the contract charges each month: its monthly fees. */
export const monthlyTotal = (fees: FeeAmount[]) =>
  sumFees(
    fees,
    (fee) => fee.chargeType === 'Recurring' && (fee.interval ?? 'monthly') === 'monthly'
  );

/** What the contract's recurring fees charge each period, by interval. */
export const recurringTotals = (fees: FeeAmount[]): Record<FeeInterval, number> => ({
  monthly: monthlyTotal(fees),
  quarterly: sumFees(fees, (fee) => fee.chargeType === 'Recurring' && fee.interval === 'quarterly'),
  annual: sumFees(fees, (fee) => fee.chargeType === 'Recurring' && fee.interval === 'annual'),
});

/** Whether any of the fees is a recurring one billed in arrears. */
export const hasFeesInArrears = (fees: FeeAmount[]) =>
  fees.some((fee) => fee.chargeType === 'Recurring' && !inAdvance(fee));

/**
 * The contract's first invoice: its one-time fees and the first period of
 * the recurring fees billed in advance, all charged on the start date. Fees
 * billed in arrears are invoiced at the end of their first period.
 */
export const firstInvoiceTotal = (fees: FeeAmount[]) => sumFees(fees, inAdvance);

/** `months` months after `date`, on its day or a shorter month's last day. */
export const addMonthsClamped = (date: Date, months: number): Date => {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
};

/**
 * The first date on or after `date` that a fee charged every `months`
 * months bills on, for a contract billed on a set day `invoiceDay` (1 to
 * 28: the account's invoice day, or the contract's own): that day of every
 * month, of January, April, July and October, or of January, as billing
 * counts periods.
 */
export const nextBillingDate = (date: Date, invoiceDay: number, months = 1): Date => {
  let billing = new Date(Date.UTC(date.getUTCFullYear(), 0, invoiceDay));
  while (billing > date) billing = new Date(Date.UTC(billing.getUTCFullYear() - 1, 0, invoiceDay));
  while (billing < date) {
    billing = new Date(
      Date.UTC(billing.getUTCFullYear(), billing.getUTCMonth() + months, invoiceDay)
    );
  }
  return billing;
};

/**
 * A contract's billing dates, as the billing provider counts them: months
 * from its start, or, for a contract billed on a set day, months from that
 * day in January 2025, so quarterly and annual fees fall in January, April,
 * July and October, and in January. `index` says which month a date is.
 */
const billingGrid = (startsAt: Date, invoiceDay?: number) => {
  const origin = invoiceDay ? new Date(Date.UTC(2025, 0, invoiceDay)) : startsAt;
  return {
    at: (month: number) =>
      invoiceDay ? new Date(Date.UTC(2025, month, invoiceDay)) : addMonthsClamped(startsAt, month),
    index: (date: Date) =>
      (date.getUTCFullYear() - origin.getUTCFullYear()) * 12 +
      date.getUTCMonth() -
      origin.getUTCMonth(),
  };
};

/**
 * When the first period of a fee charged every `months` months ends, for
 * a contract starting on `startsAt` that the account moves onto at
 * `movedAt` (its start when unset): the fee's first billing date after
 * both. A contract billed on its start day bills `months` months on, on
 * the same day or the last day of a shorter month (a monthly fee starting
 * on 31 January's first period ends on 28 or 29 February). One billed on a
 * set day (`invoiceDay` set) bills on that day.
 *
 * A contract set after it starts is still charged from its start, so its
 * first period runs to the first billing date after it's set, and can take
 * in a period that has already ended.
 */
export const firstPeriodEnd = (
  startsAt: Date,
  months = 1,
  invoiceDay?: number,
  movedAt?: Date
): Date => {
  const from = movedAt && movedAt > startsAt ? movedAt : startsAt;
  if (invoiceDay) {
    const next = nextBillingDate(from, invoiceDay, months);
    if (next > from) return next;
    const grid = billingGrid(startsAt, invoiceDay);
    return grid.at(grid.index(next) + months);
  }
  let periods = 1;
  while (addMonthsClamped(startsAt, months * periods) <= from) periods++;
  return addMonthsClamped(startsAt, months * periods);
};

/**
 * What a recurring fee of `amount`, charged every `months` months, charges
 * for its first period, from `startsAt` to `end` (its firstPeriodEnd), as
 * the billing provider works it out: each billing period it covers,
 * prorated by time for the part from the start, rounded to the cent once.
 * A contract billed on its start day only covers whole periods; one billed
 * on a set day (`invoiceDay`) has a part period first.
 */
export const firstPeriodCharge = (
  amount: number,
  startsAt: Date,
  end: Date,
  months = 1,
  invoiceDay?: number
): number => {
  const grid = billingGrid(startsAt, invoiceDay);
  const start = startsAt.getTime();
  let total = 0;
  for (let to = grid.index(end); grid.at(to).getTime() > start; to -= months) {
    const periodEnd = grid.at(to).getTime();
    const periodStart = grid.at(to - months).getTime();
    total += (amount * (periodEnd - Math.max(periodStart, start))) / (periodEnd - periodStart);
  }
  return cents(total);
};

/**
 * When a recurring fee charged for `periods` periods from a contract's start
 * stops: that many intervals on, on the start's day of the month, or the
 * last day of a shorter month, as billing's status.contract.fees[].endsAt.
 * A contract billed on a set day counts them from the fee's first billing
 * date, after the prorated first period.
 */
export const feeEndsAt = (
  startsAt: Date,
  interval: FeeInterval | undefined,
  periods: number,
  invoiceDay?: number
) => {
  const months = intervalMonths(interval);
  const from = invoiceDay ? nextBillingDate(startsAt, invoiceDay, months) : startsAt;
  return addMonthsClamped(from, months * periods);
};

/**
 * When a recurring fee's first period ends: its firstPeriodEnd, or, for a
 * fee with a set number of periods, its end (feeEndsAt) when that's sooner,
 * as it can be for a contract set after it starts.
 */
export const feeFirstPeriodEnd = (
  startsAt: Date,
  fee: { interval?: FeeInterval; periods?: number },
  invoiceDay?: number,
  movedAt?: Date
): Date => {
  const end = firstPeriodEnd(startsAt, intervalMonths(fee.interval), invoiceDay, movedAt);
  if (!fee.periods) return end;
  const endsAt = feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay);
  return endsAt < end ? endsAt : end;
};

/**
 * When a recurring fee with a set number of periods would have ended, if
 * that's on or before `now`: billing refuses a contract set then, since
 * none of the fee is left to charge. Undefined when it hasn't.
 */
export const feeEndedBefore = (
  startsAt: Date,
  fee: { interval?: FeeInterval; periods?: number },
  now: Date,
  invoiceDay?: number
): Date | undefined => {
  if (!fee.periods) return undefined;
  const endsAt = feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay);
  return endsAt <= now ? endsAt : undefined;
};

/**
 * The contract's first invoice, for an account that moves onto it at
 * `movedAt`: its one-time fees, and each recurring fee billed in advance
 * for its own first period (firstPeriodCharge), charged from the start
 * whenever the contract is set. A contract set ahead of its start gets
 * whole periods, unless it bills on a set day (`invoiceDay`), whose first
 * period runs to the next one and is prorated. One set after its start
 * runs each first period to the fee's first billing date after `movedAt`,
 * or to the fee's end, when it has a set number of periods ending sooner.
 */
export const contractFirstInvoiceTotal = (
  fees: FeeAmount[],
  startsAt: Date,
  movedAt: Date,
  invoiceDay?: number
) =>
  cents(
    fees
      .filter((fee) => !Number.isNaN(fee.amount) && inAdvance(fee))
      .reduce((total, fee) => {
        if (fee.chargeType !== 'Recurring') return total + feeTotal(fee);
        const end = feeFirstPeriodEnd(startsAt, fee, invoiceDay, movedAt);
        return (
          total +
          firstPeriodCharge(feeTotal(fee), startsAt, end, intervalMonths(fee.interval), invoiceDay)
        );
      }, 0)
  );

/**
 * The day of the month a contract bills on: its UTC start date's, or the
 * set day it bills on (`invoiceDay`), the account's invoice day or its own.
 */
export const contractBillingDay = (startsAt: Date, invoiceDay?: number) =>
  invoiceDay ?? startsAt.getUTCDate();

/**
 * The set day a contract bills on: the account's invoice day for
 * InvoiceDay, its own day for DayOfMonth, or undefined when it bills on its
 * start day.
 */
export const contractInvoiceDay = (
  choice: Partial<ContractBillingDayChoice> | null | undefined,
  terms: { invoiceDayOfMonth?: number } | undefined
): number | undefined => {
  if (choice?.billingDay === 'InvoiceDay') return accountInvoiceDay(terms);
  if (choice?.billingDay === 'DayOfMonth' && isBillingDayOfMonth(choice.billingDayOfMonth)) {
    return choice.billingDayOfMonth;
  }
  return undefined;
};

/**
 * The billing cycle an account is on. A contract that has started bills
 * monthly on its start day, whatever the account's payment terms say;
 * before it starts, and without one, the account's terms apply.
 */
export const billingCycleTerms = (
  terms: PaymentTermsInput | undefined,
  contract: ContractState | null | undefined
): PaymentTermsInput | undefined =>
  contract?.started
    ? {
        invoiceDayOfMonth: contractBillingDay(
          contract.startsAt,
          contractInvoiceDay(contract, terms)
        ),
        invoiceFrequency: 'Monthly',
      }
    : terms;
