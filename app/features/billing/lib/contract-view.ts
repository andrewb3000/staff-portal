import {
  getEffectiveNetDays,
  getInvoicePhase,
  getServicePricingDisplayName,
  parseAmount,
  snapshotAsPricing,
  type BillingAccount,
  type Invoice,
} from '../utils';
import {
  contractInvoiceDay,
  discountedFeeTotal,
  feeEndsAt,
  addMonthsClamped,
  getContractFees,
  isContractDraft,
  nextBillingDate,
  offerBillsUsage,
  recurringTotals,
  type ContractFee,
  type ContractState,
  type FeeInterval,
} from './contract';
import type { PricingTax } from './contract-list-fees';
import {
  contractInvoiceSchedule,
  upcomingInvoices,
  type ScheduledCharge,
  type ScheduledInvoice,
} from './contract-schedule';
import { rateSlots, type RateSlotLabel } from './contract-usage';
import { resolveOfferServiceDiscounts } from './offer-discounts';
import type {
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';

/**
 * The account's Contract page, worked out from what billing publishes on the
 * account (status.contract) and the same invoice schedule that draws
 * "Upcoming invoices": one row per fee with when it last billed, when it
 * bills next and when it ends, and the totals for the page's tiles.
 *
 * Like the schedule, the dates and amounts are an estimate from the fees:
 * before tax, usage and any discount on the whole offer.
 *
 * A contract's fees can be changed after it starts. Billing only publishes
 * the fees now on the contract, not the earlier ones, so nothing here is
 * worked out for the time before they took effect: a blank is better than a
 * figure the data can't support (see contractFeesVersion).
 */

type AccountContract = NonNullable<NonNullable<BillingAccount['status']>['contract']>;
type AccountContractFee = NonNullable<AccountContract['fees']>[number];
type AccountContractTerm = NonNullable<AccountContract['term']>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The longest schedule worked out, in months from the contract's start. */
const MAX_SCHEDULE_MONTHS = 600;

/** How far past now the schedule reaches, so an annual fee's next bill is in it. */
const SCHEDULE_MONTHS_AHEAD = 12;

/** Round to cents, as billing does. */
const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Calendar months from one date's month to another's (UTC). */
const monthsBetween = (from: Date, to: Date) =>
  (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

const validDate = (value: string | undefined): Date | undefined => {
  const date = value ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

/** How each pricing in an Offer's snapshot is taxed, by pricing name. */
const offerTaxByPricing = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): Map<string, PricingTax> =>
  new Map(
    (offer?.spec?.servicePricings ?? []).flatMap((snapshot): [string, PricingTax][] =>
      snapshot.spec?.tax ? [[snapshot.name, { ...snapshot.spec.tax }]] : []
    )
  );

/**
 * How a contract fee is taxed. Billing is adding `tax` to each fee in
 * status.contract.fees (milo-os/billing#324); until that's released and in
 * the generated types, it's read from the Offer snapshot's pricing. Then
 * this returns `fee.tax`.
 */
const contractFeeTax = (
  fee: AccountContractFee,
  offerTax: Map<string, PricingTax>
): PricingTax | undefined => offerTax.get(fee.name);

/** A contract fee, with when billing says it ends, where it says. */
export interface ContractViewFee extends ContractFee {
  /** The end of a recurring fee's last period, from status.contract.fees[].endsAt. */
  endsAt?: Date;
}

/**
 * The contract's fixed fees, from the account's status.contract.fees with
 * each fee's discount from status.discounts, in the order billing lists
 * them. Before billing has published the contract on the account, they're
 * read from the Offer's snapshot instead, as the overview's Plan card does.
 */
export const accountContractFees = (
  account: BillingAccount,
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined
): ContractViewFee[] => {
  const contract = account.status?.contract;
  if (!contract) return getContractFees(offer);
  // A contract that only bills usage has none.
  const published = contract.fees ?? [];
  const discounts = new Map(
    (account.status?.discounts ?? []).map((discount) => [discount.name, discount.percentage])
  );
  const offerTax = offerTaxByPricing(offer);
  // The list fee a customer's own amount is for isn't published on the
  // account either; the Offer's snapshot has it.
  const basedOn = new Map(
    (offer?.spec?.servicePricings ?? []).map((snapshot) => [snapshot.name, snapshot.spec?.basedOn])
  );
  return published.flatMap((fee): ContractViewFee[] => {
    const amount = Number.parseFloat(fee.amount);
    if (Number.isNaN(amount)) return [];
    const tax = contractFeeTax(fee, offerTax);
    const endsAt = validDate(fee.endsAt);
    return [
      {
        ...(endsAt ? { endsAt } : {}),
        name: fee.name,
        label: fee.displayName || fee.name,
        chargeType: fee.chargeType,
        amount,
        quantity: fee.quantity && fee.quantity > 0 ? fee.quantity : 1,
        pricingUnit: fee.pricingUnit || undefined,
        sku: fee.sku || undefined,
        ...(tax ? { tax } : {}),
        serviceRef: fee.serviceRef || undefined,
        basedOn: basedOn.get(fee.name) || undefined,
        discount: discounts.get(fee.name) || undefined,
        description: fee.description?.trim() || undefined,
        ...(fee.chargeType === 'OneTime' && fee.servicePeriod
          ? { servicePeriod: { ...fee.servicePeriod } }
          : {}),
        ...(fee.chargeType === 'Recurring'
          ? {
              interval: fee.interval ?? 'monthly',
              billingTiming: fee.billingTiming ?? 'InAdvance',
              periods: fee.periods || undefined,
            }
          : {}),
      },
    ];
  });
};

/** A contract's term and where it is now, from status.contract.term. */
export interface ContractTerm {
  phase: AccountContractTerm['phase'];
  atEnd: AccountContractTerm['atEnd'];
  /** The first term's length. */
  months: number;
  /** Each renewal's length, when it renews. */
  renewMonths?: number;
  renewals: number;
  currentTermStartsAt: Date;
  /** When the current term ends; when the last one did, month to month or stopped. */
  endsAt: Date;
  renewalDueAt?: Date;
  /** When a contract set to stop stops. */
  stopsAt?: Date;
}

/** The account's contract term, or null for a contract without one. */
export const getContractTerm = (account: BillingAccount): ContractTerm | null => {
  const term = account.status?.contract?.term;
  const currentTermStartsAt = validDate(term?.currentTermStartsAt);
  const endsAt = validDate(term?.endsAt);
  if (!term || !currentTermStartsAt || !endsAt) return null;
  return {
    phase: term.phase,
    atEnd: term.atEnd,
    months: term.months,
    renewMonths: term.atEnd === 'Renew' ? term.renewMonths || term.months : undefined,
    renewals: term.renewals ?? 0,
    currentTermStartsAt,
    endsAt,
    renewalDueAt: validDate(term.renewalDueAt),
    stopsAt: validDate(term.stopsAt),
  };
};

/** When the contract stops charging, if it has stopped or is set to. */
export const contractStopsAt = (
  term: Pick<ContractTerm, 'phase' | 'endsAt' | 'stopsAt'> | null | undefined
): Date | undefined => (term?.phase === 'Stopped' ? term.endsAt : term?.stopsAt);

/**
 * How far through its current term a contract is: the term's length in
 * months, which month of it now falls in ("month 4 of 12"), and the share of
 * it gone by, for a progress bar.
 */
export const termProgress = (
  term: Pick<ContractTerm, 'currentTermStartsAt' | 'endsAt'>,
  now: Date
): { months: number; month: number; share: number } => {
  const start = term.currentTermStartsAt;
  const months = Math.max(1, monthsBetween(start, term.endsAt));
  // Whole months gone by: the month now is in doesn't count until its day comes.
  const elapsed = monthsBetween(start, now) - (now.getUTCDate() < start.getUTCDate() ? 1 : 0);
  const length = term.endsAt.getTime() - start.getTime();
  return {
    months,
    month: Math.min(months, Math.max(1, elapsed + 1)),
    share: length > 0 ? Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / length)) : 0,
  };
};

/**
 * Which version of its fees a contract is on, and since when. Billing
 * publishes only the fees now on the contract (status.contract.fees), so
 * this is what says how far back they can be trusted.
 */
export interface ContractFeesVersion {
  /**
   * When the fees now on the contract took effect, or will: the contract's
   * start, unless they were changed after it.
   */
  feesFrom: Date;
  /** The fees were changed after the contract started. */
  amended: boolean;
  /** The change is still waiting for its date. */
  pending: boolean;
  /**
   * Whether it could be told if the contract was amended. Unset while the
   * account's contract Offers load, or if they couldn't be read: then
   * `amended` is only what the entitlement says, a change still pending.
   */
  known: boolean;
}

/** The contract's first billing date on or after `at`. */
const billingDateOnOrAfter = (startsAt: Date, at: Date, invoiceDay?: number): Date => {
  if (invoiceDay) return nextBillingDate(at, invoiceDay, 1);
  const guess = Math.max(0, monthsBetween(startsAt, at) - 1);
  const months = [guess, guess + 1, guess + 2].find(
    (count) => addMonthsClamped(startsAt, count).getTime() >= at.getTime()
  );
  return addMonthsClamped(startsAt, months ?? guess + 2);
};

/** Whether an Offer is a published version of the account's contract. */
const isPublishedOffer = (offer: ComMiloapisBillingV1Alpha1Offer) =>
  !isContractDraft(offer) && offer.spec?.launchStage !== 'Draft';

/**
 * Whether the contract's fees were changed after it started, and when the
 * ones it has now take or took effect.
 *
 * A change that hasn't happened yet is on the entitlement: openmeter-provider
 * holds it until the end of the billing period (contract.changeAt), then
 * removes the mark. After that, the sign is the contract's Offers. Every
 * version of a contract's fees is published as a new Offer and the earlier
 * ones are kept, so a contract whose Offer was published after it started,
 * with an earlier one before it, was amended; its fees took effect on the
 * first billing date after the Offer was published.
 *
 * `contractOffers` are the Offers labelled for the account's contract, the
 * current one included; undefined when they aren't loaded. A contract
 * changed some other way than the staff portal's editor leaves no such
 * trail, and reads as never amended.
 */
export const contractFeesVersion = ({
  contract,
  offerName,
  contractOffers,
  invoiceDay,
  now,
}: {
  contract: Pick<ContractState, 'startsAt' | 'started' | 'changeAt'>;
  /** The Offer on the entitlement: the contract's current version. */
  offerName: string;
  contractOffers: readonly ComMiloapisBillingV1Alpha1Offer[] | undefined;
  /** Set when the contract bills on the account's invoice day. */
  invoiceDay?: number;
  now: Date;
}): ContractFeesVersion => {
  const known = contractOffers !== undefined;
  if (contract.started && contract.changeAt && contract.changeAt > contract.startsAt) {
    return {
      feesFrom: contract.changeAt,
      amended: true,
      pending: contract.changeAt.getTime() > now.getTime(),
      known,
    };
  }
  const unchanged = { feesFrom: contract.startsAt, amended: false, pending: false, known };
  const published = (contractOffers ?? []).filter(isPublishedOffer);
  const current = published.find((offer) => offer.metadata?.name === offerName);
  const publishedAt = validDate(current?.metadata?.creationTimestamp);
  if (!contract.started || !publishedAt || publishedAt <= contract.startsAt) return unchanged;
  const hasEarlier = published.some((offer) => {
    const at = validDate(offer.metadata?.creationTimestamp);
    return offer.metadata?.name !== offerName && at !== undefined && at < publishedAt;
  });
  // Published after the start with nothing before it: set up on its start day.
  if (!hasEarlier) return unchanged;
  const feesFrom = billingDateOnOrAfter(contract.startsAt, publishedAt, invoiceDay);
  return { feesFrom, amended: true, pending: feesFrom.getTime() > now.getTime(), known };
};

/**
 * When the account went onto its contract, as near as can be told: its
 * start, or when the first version of it was published if that was later (a
 * contract set up during its start day). An invoice from before then isn't
 * the contract's.
 */
export const contractInvoicesSince = (
  startsAt: Date,
  contractOffers: readonly ComMiloapisBillingV1Alpha1Offer[] | undefined
): Date => {
  const published = (contractOffers ?? [])
    .filter(isPublishedOffer)
    .flatMap((offer) => validDate(offer.metadata?.creationTimestamp) ?? [])
    .sort((a, b) => a.getTime() - b.getTime());
  const [first] = published;
  return first && first > startsAt ? first : startsAt;
};

/** One published version of a contract's fees: its Offer, and when it took effect. */
export interface ContractVersion {
  offer: ComMiloapisBillingV1Alpha1Offer;
  effectiveAt: Date;
}

/**
 * The versions of the contract's fees that were in force, oldest first, the
 * current one last: each a published Offer and the date its fees took, or
 * take, effect. Worked out from the account's contract Offers, which keep
 * every version's pricing snapshot, by openmeter-provider's rule: the first
 * is the contract from its start, and a change made after the start takes
 * effect on the next billing date. One replaced before its date never did,
 * so it's left out.
 *
 * Undefined when it can't be told: the Offers aren't loaded, or the
 * entitlement isn't on the newest of them (a contract changed some other
 * way than the staff portal's editor).
 */
export const contractVersions = ({
  contract,
  offerName,
  contractOffers,
  invoiceDay,
}: {
  contract: Pick<ContractState, 'startsAt' | 'started' | 'changeAt'>;
  offerName: string;
  contractOffers: readonly ComMiloapisBillingV1Alpha1Offer[] | undefined;
  invoiceDay?: number;
}): ContractVersion[] | undefined => {
  const { startsAt } = contract;
  const published = (contractOffers ?? [])
    .filter(isPublishedOffer)
    .flatMap((offer) => {
      const at = validDate(offer.metadata?.creationTimestamp);
      return at ? [{ offer, at }] : [];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const newest = published[published.length - 1];
  if (!newest || newest.offer.metadata?.name !== offerName) return undefined;
  const dated = published.map(({ offer, at }, index) => ({
    offer,
    at,
    effectiveAt:
      index === 0 || at <= startsAt ? startsAt : billingDateOnOrAfter(startsAt, at, invoiceDay),
  }));
  const pendingAt =
    contract.started && contract.changeAt && contract.changeAt > startsAt
      ? contract.changeAt
      : undefined;
  return dated
    .filter(
      (version, index) =>
        index === dated.length - 1 || dated[index + 1].at.getTime() >= version.effectiveAt.getTime()
    )
    .map(({ offer, effectiveAt }, index, chain) => ({
      offer,
      // The provider's own date for a change still waiting wins.
      effectiveAt: index === chain.length - 1 && index > 0 && pendingAt ? pendingAt : effectiveAt,
    }));
};

/**
 * Where a version of the contract's fees stands: `next` waits for its date,
 * `current` is the one billed today, and `past` was replaced.
 */
export type OfferVersionRole = 'current' | 'next' | 'past';

/** A version of the contract's fees with the days it was, or is, in force. */
export interface OfferVersionPeriod {
  offer: ComMiloapisBillingV1Alpha1Offer;
  /** Its Offer's name, which picks it out. */
  name: string;
  /** When it took, or takes, effect. */
  from: Date;
  /** Its last day: the day before the next version took effect. Unset for the newest. */
  through?: Date;
  role: OfferVersionRole;
}

/**
 * The contract's versions (see contractVersions) with the days each was in
 * force, oldest first, and which of them is billed today.
 */
export const offerVersionPeriods = (
  versions: readonly ContractVersion[],
  now: Date
): OfferVersionPeriod[] =>
  versions.map(({ offer, effectiveAt }, index): OfferVersionPeriod => {
    const next = versions[index + 1];
    const role: OfferVersionRole =
      effectiveAt > now ? 'next' : !next || next.effectiveAt > now ? 'current' : 'past';
    return {
      offer,
      name: offer.metadata?.name ?? '',
      from: effectiveAt,
      ...(next ? { through: new Date(next.effectiveAt.getTime() - DAY_MS) } : {}),
      role,
    };
  });

const withCharges = (invoice: ScheduledInvoice, charges: ScheduledCharge[]): ScheduledInvoice => ({
  ...invoice,
  charges,
  total: cents(charges.reduce((sum, charge) => sum + charge.total, 0)),
});

/**
 * A charge in arrears for a period a stop cuts short: the part of the
 * period before the stop, charged in proportion to its length, as
 * OpenMeter prorates a flat fee whose subscription ends mid-period.
 */
const partCharge = (charge: ScheduledCharge, stop: Date): ScheduledCharge[] => {
  const { period } = charge;
  if (!period || period.from >= stop || period.to <= stop) return [];
  const share =
    (stop.getTime() - period.from.getTime()) / (period.to.getTime() - period.from.getTime());
  return [
    {
      ...charge,
      total: cents(charge.total * share),
      period: { from: period.from, to: stop },
      wholeTotal: charge.total,
    },
  ];
};

/**
 * The schedule without what a stop leaves out: the schedule is worked out
 * from the fees alone, so it runs on past one. Nothing is invoiced after the
 * stop, and no fee is charged for a period starting on or after it.
 *
 * A fee in arrears whose period runs past the stop is charged for the part
 * before it, on the stop's date: billing ends the subscription then, and
 * invoices what it owes. One in advance was charged for its period already,
 * and isn't refunded.
 */
const cutAtStop = (schedule: ScheduledInvoice[], stop: Date): ScheduledInvoice[] => {
  const later = schedule.filter((invoice) => invoice.date > stop);
  const parts = later.flatMap((invoice) =>
    invoice.charges.flatMap((charge) => partCharge(charge, stop))
  );
  // Due as long after the stop as the invoices it replaces were after theirs.
  const dueAfter = later[0]?.dueDate
    ? later[0].dueDate.getTime() - later[0].date.getTime()
    : undefined;
  const kept = schedule.flatMap((invoice): ScheduledInvoice[] => {
    if (invoice.date > stop) return [];
    const charges = invoice.charges.filter((charge) => !charge.period || charge.period.from < stop);
    const onStop = invoice.date.getTime() === stop.getTime() ? parts : [];
    if (charges.length === 0 && onStop.length === 0 && !invoice.billsUsage) return [];
    return [withCharges(invoice, [...charges, ...onStop])];
  });
  const hasStopInvoice = kept.some((invoice) => invoice.date.getTime() === stop.getTime());
  if (parts.length === 0 || hasStopInvoice) return kept;
  return [
    ...kept,
    withCharges(
      {
        date: stop,
        ...(dueAfter !== undefined ? { dueDate: new Date(stop.getTime() + dueAfter) } : {}),
        charges: [],
        total: 0,
        billsUsage: false,
      },
      parts
    ),
  ];
};

/** When a recurring fee's own periods run out, counted from the contract's start. */
const feeOwnEnd = (
  fee: ContractViewFee,
  startsAt: Date,
  invoiceDay: number | undefined
): Date | undefined =>
  fee.chargeType !== 'Recurring'
    ? undefined
    : (fee.endsAt ??
      (fee.periods ? feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay) : undefined));

interface ContractScheduleInput {
  startsAt: Date;
  fees: ContractViewFee[];
  billsUsage: boolean;
  netDays?: number;
  /** Set when the contract bills on the account's invoice day, not its start's. */
  invoiceDay?: number;
  term?: ContractTerm | null;
  /**
   * When the fees took effect, for a contract amended after it started
   * (see contractFeesVersion). Unset, they're the contract's from its start.
   */
  feesFrom?: Date;
  /**
   * When a later version of the fees replaced these, or will: nothing is
   * charged for a period from then. Unset for the newest version.
   */
  until?: Date;
  now: Date;
}

/** The earlier of two dates, either of which may be unset. */
const earliest = (a: Date | undefined, b: Date | undefined) =>
  a && b ? (a.getTime() <= b.getTime() ? a : b) : (a ?? b);

/**
 * The contract's invoices for the fees it has now, by
 * contractInvoiceSchedule: far enough to reach a year past now and the end
 * of the current term however old the contract is, and no further than its
 * stop.
 *
 * For a contract amended after it started, the schedule starts when the new
 * fees do (`feesFrom`), not at the contract's start: the first bill of a fee
 * in advance is then, and of one in arrears a period later. Nothing is
 * scheduled before it, since the fees charged then aren't known. The
 * contract still bills on its own day, and its fees' periods still count
 * from its start, as openmeter-provider keeps them.
 */
export const contractPageSchedule = ({
  startsAt,
  fees,
  billsUsage,
  netDays,
  invoiceDay,
  term,
  feesFrom,
  until,
  now,
}: ContractScheduleInput): ScheduledInvoice[] => {
  const amendedAt = feesFrom && feesFrom > startsAt ? feesFrom : undefined;
  const from = amendedAt ?? startsAt;
  const months = Math.min(
    MAX_SCHEDULE_MONTHS,
    Math.max(
      SCHEDULE_MONTHS_AHEAD,
      monthsBetween(from, now) + SCHEDULE_MONTHS_AHEAD,
      // An invoice on the term's last billing date can charge for its last period.
      term ? monthsBetween(from, term.endsAt) + 2 : 0
    )
  );
  const ends = new Map(fees.map((fee) => [fee.name, feeOwnEnd(fee, startsAt, invoiceDay)]));
  const scheduled = contractInvoiceSchedule({
    startsAt: from,
    // Amended, a fee's periods don't count from when the schedule starts, and
    // its one-time fees were charged before: the fees' own ends cut it below.
    fees: amendedAt
      ? fees
          .filter((fee) => fee.chargeType === 'Recurring')
          .map((fee) => ({ ...fee, periods: undefined }))
      : fees,
    billsUsage,
    netDays,
    invoiceDay,
    months,
  });
  // A contract billing on its start's day keeps that day after a change: one
  // started on the 31st and amended from 28 February bills on 31 March next.
  const monthsIn = amendedAt && !invoiceDay ? monthsBetween(startsAt, amendedAt) : undefined;
  // Only when the change is on one of the contract's billing dates, as it is
  // unless openmeter-provider had to make it late.
  const offset =
    monthsIn !== undefined &&
    amendedAt &&
    utcDay(addMonthsClamped(startsAt, monthsIn)) === utcDay(amendedAt)
      ? monthsIn
      : undefined;
  const onContractDay = (date: Date) =>
    offset === undefined
      ? date
      : addMonthsClamped(startsAt, offset + monthsBetween(amendedAt ?? startsAt, date));
  // The invoice a change takes effect on also bills the usage before it, so
  // it's there even when none of the new fees is billed in advance.
  const atChange: ScheduledInvoice[] =
    amendedAt &&
    billsUsage &&
    !scheduled.some((invoice) => invoice.date.getTime() === from.getTime())
      ? [{ date: from, charges: [], total: 0, billsUsage: true }]
      : [];
  const schedule = [...atChange, ...scheduled].flatMap((invoice): ScheduledInvoice[] => {
    const date = onContractDay(invoice.date);
    const charges = invoice.charges
      .map((charge) =>
        charge.period
          ? {
              ...charge,
              period: {
                from: onContractDay(charge.period.from),
                to: onContractDay(charge.period.to),
              },
            }
          : charge
      )
      .filter((charge) => {
        const end = ends.get(charge.name);
        return !end || !charge.period || charge.period.from < end;
      });
    const usage =
      invoice.billsUsage ||
      Boolean(amendedAt && billsUsage && invoice.date.getTime() === from.getTime());
    if (charges.length === 0 && !usage) return [];
    return [
      {
        ...withCharges(invoice, charges),
        date,
        dueDate: netDays === undefined ? undefined : new Date(date.getTime() + netDays * DAY_MS),
        billsUsage: usage,
      },
    ];
  });
  const stop = earliest(contractStopsAt(term), until);
  return stop ? cutAtStop(schedule, stop) : schedule;
};

/**
 * Where a fee stands: charged every period, finished, a one-time fee already
 * charged, waiting for the contract to start, or, for a change of fees that
 * hasn't taken effect, waiting for that.
 */
export type ContractFeeStatus = 'active' | 'ended' | 'billed' | 'scheduled' | 'pending';

/** One of a fee's charges: the invoice's date and the period it's for. */
export interface FeeBilling {
  date: Date;
  /** The period a recurring fee is charged for, to its end (exclusive). */
  period?: { from: Date; to: Date };
  /**
   * Set when the charge is for part of the fee's period, cut short by a stop
   * or a change of fees: what it charges for that part.
   */
  partTotal?: number;
}

/** One fee on the Contract page. */
export interface ContractFeeRow {
  fee: ContractViewFee;
  /** What the customer pays each period, after the fee's discount. */
  amount: number;
  /**
   * The fee's latest charge on an invoice dated today or earlier. For an
   * amended contract, only since its fees took effect: unset doesn't mean
   * never billed there (see ContractView.amended).
   */
  lastBilled?: FeeBilling;
  /** Its next charge; unset when there's nothing more to bill. */
  nextBill?: FeeBilling;
  /** When a recurring fee stops; unset for one with no end, and for a one-time fee. */
  endsAt?: Date;
  /**
   * Why it stops: its own periods run out, the contract stops, or a later
   * version of the fees replaces this one.
   */
  endReason?: 'periods' | 'contractStop' | 'replaced';
  status: ContractFeeStatus;
  /** What it charges across the value window (see contractValueWindow). */
  termValue: number;
}

/**
 * The stretch of the contract the page's "value" covers: the current term,
 * or, for a contract without one or running month to month, the contract
 * year now falls in (from the start date's anniversary to the next).
 */
export interface ContractValueWindow {
  kind: 'term' | 'year';
  from: Date;
  /** Exclusive. */
  to: Date;
}

export const contractValueWindow = (
  startsAt: Date,
  term: ContractTerm | null | undefined,
  now: Date
): ContractValueWindow => {
  if (term && term.phase !== 'MonthToMonth') {
    return { kind: 'term', from: term.currentTermStartsAt, to: term.endsAt };
  }
  // The latest anniversary on or before now; the first year before it starts.
  const guess = Math.max(0, Math.floor(monthsBetween(startsAt, now) / 12));
  const years = guess > 0 && addMonthsClamped(startsAt, guess * 12) > now ? guess - 1 : guess;
  return {
    kind: 'year',
    from: addMonthsClamped(startsAt, years * 12),
    to: addMonthsClamped(startsAt, (years + 1) * 12),
  };
};

interface FeeCharge {
  date: Date;
  charge: ScheduledCharge;
}

/** Whether a charge is for the window: by its period's start, or its date without one. */
const inWindow = ({ date, charge }: FeeCharge, window: ContractValueWindow) => {
  const at = charge.period?.from ?? date;
  return at >= window.from && at < window.to;
};

const billingOf = ({ date, charge }: FeeCharge): FeeBilling => ({
  date,
  ...(charge.period ? { period: charge.period } : {}),
  ...(charge.wholeTotal !== undefined ? { partTotal: charge.total } : {}),
});

const sumCharges = (charges: FeeCharge[]) =>
  cents(charges.reduce((total, { charge }) => total + charge.total, 0));

const feeRow = ({
  fee,
  charges,
  started,
  pendingFrom,
  stop,
  replacedAt,
  window,
  startsAt,
  invoiceDay,
  now,
}: {
  fee: ContractViewFee;
  /** The fee's charges on the schedule, in date order. */
  charges: FeeCharge[];
  started: boolean;
  /** When a change of fees takes effect, while it's still to come. */
  pendingFrom?: Date;
  stop?: Date;
  /** When a later version of the fees replaced these, or will. */
  replacedAt?: Date;
  window: ContractValueWindow;
  startsAt: Date;
  invoiceDay?: number;
  now: Date;
}): ContractFeeRow => {
  // TODO: once milo-os/billing#324 and milo-os/openmeter-provider#162 ship,
  // Invoice.status.lines[].source.servicePricingRef says exactly which invoice
  // billed each fee. Read Last billed (and the page's invoiced-so-far) from
  // the invoices' lines then, not from the schedule and a match by date
  // (invoiceForBillingDate), and the gaps for amended contracts close.
  const billed = charges.filter(({ date }) => date.getTime() <= now.getTime());
  const upcoming = charges.filter(({ date }) => date.getTime() > now.getTime());
  const recurring = fee.chargeType === 'Recurring';
  const ownEnd = feeOwnEnd(fee, startsAt, invoiceDay);
  const stopsFirst = recurring && stop && (!ownEnd || stop < ownEnd);
  const endsAt = stopsFirst ? stop : ownEnd;
  return {
    fee,
    amount: discountedFeeTotal(fee),
    lastBilled: billed.length > 0 ? billingOf(billed[billed.length - 1]) : undefined,
    nextBill: upcoming.length > 0 ? billingOf(upcoming[0]) : undefined,
    endsAt,
    endReason: !endsAt
      ? undefined
      : !stopsFirst
        ? 'periods'
        : replacedAt && stop.getTime() === replacedAt.getTime()
          ? 'replaced'
          : 'contractStop',
    status: !started
      ? 'scheduled'
      : !recurring
        ? 'billed'
        : endsAt && endsAt.getTime() <= now.getTime()
          ? 'ended'
          : // A fee that ends by the change is on the earlier version too, running out.
            pendingFrom && !(endsAt && endsAt.getTime() <= pendingFrom.getTime())
            ? 'pending'
            : 'active',
    termValue: sumCharges(charges.filter((charge) => inWindow(charge, window))),
  };
};

/** Whether a fee is still to be charged: running, or waiting to start. */
export const isOpenFeeStatus = (status: ContractFeeStatus) =>
  status === 'active' || status === 'scheduled' || status === 'pending';

/** Everything the Contract page shows that's worked out from the fees. */
export interface ContractView {
  /** One row per fee, recurring fees first, each kind in the contract's order. */
  rows: ContractFeeRow[];
  /** The schedule the rows are read from, which also lists the invoices to come. */
  schedule: ScheduledInvoice[];
  /** The invoices still to come: those dated after now. */
  upcoming: ScheduledInvoice[];
  /** What the recurring fees still running come to each period, after discounts. */
  recurring: Record<FeeInterval, number>;
  /** What the one-time fees come to, after discounts. */
  oneTimeTotal: number;
  window: ContractValueWindow;
  /**
   * The fixed fees across the window. For a contract amended inside it,
   * only from when its fees took effect (`valueFrom`).
   */
  termValue: number;
  /** Set when the value leaves out the start of the window, before the fees changed. */
  valueFrom?: Date;
  /**
   * How much of the value is on invoices dated today or earlier, by the
   * schedule. Unset when that can't be said: the fees were changed after
   * the contract started, so what it billed before isn't known, or it
   * couldn't be told whether they were.
   */
  invoicedSoFar?: number;
  /** When the fees now on the contract took effect, or will. */
  feesFrom: Date;
  /** The fees were changed after the contract started. */
  amended: boolean;
  /** The change hasn't taken effect yet: until `feesFrom`, earlier fees are billed. */
  pending: boolean;
}

export const buildContractView = ({
  startsAt,
  started,
  fees,
  billsUsage,
  netDays,
  invoiceDay,
  term,
  version,
  until,
  now,
}: Omit<ContractScheduleInput, 'feesFrom'> & {
  /** Whether the contract has started (see getContractState). */
  started: boolean;
  /** Which version of its fees the contract is on; never amended when unset. */
  version?: ContractFeesVersion;
}): ContractView => {
  const amended = Boolean(version?.amended && version.feesFrom > startsAt);
  const feesFrom = amended && version ? version.feesFrom : startsAt;
  const pending = amended && feesFrom.getTime() > now.getTime();
  const schedule = contractPageSchedule({
    startsAt,
    fees,
    billsUsage,
    netDays,
    invoiceDay,
    term,
    feesFrom,
    until,
    now,
  });
  const window = contractValueWindow(startsAt, term, now);
  const stop = earliest(contractStopsAt(term), until);
  const chargesByFee = schedule.reduce((byFee, invoice) => {
    invoice.charges.forEach((charge) =>
      byFee.set(charge.name, [...(byFee.get(charge.name) ?? []), { date: invoice.date, charge }])
    );
    return byFee;
  }, new Map<string, FeeCharge[]>());
  const rows = [
    ...fees.filter((fee) => fee.chargeType === 'Recurring'),
    ...fees.filter((fee) => fee.chargeType === 'OneTime'),
  ].map((fee) =>
    feeRow({
      fee,
      charges: chargesByFee.get(fee.name) ?? [],
      started,
      pendingFrom: pending ? feesFrom : undefined,
      stop,
      replacedAt: until,
      window,
      startsAt,
      invoiceDay,
      now,
    })
  );
  const inTerm = [...chargesByFee.values()].flat().filter((charge) => inWindow(charge, window));
  return {
    rows,
    schedule,
    upcoming: upcomingInvoices(schedule, now),
    recurring: recurringTotals(
      rows
        .filter((row) => isOpenFeeStatus(row.status))
        .map((row) => ({ ...row.fee, amount: row.amount, quantity: 1 }))
    ),
    oneTimeTotal: cents(
      rows
        .filter((row) => row.fee.chargeType === 'OneTime')
        .reduce((total, row) => total + row.amount, 0)
    ),
    window,
    termValue: sumCharges(inTerm),
    valueFrom: amended && feesFrom > window.from ? feesFrom : undefined,
    invoicedSoFar:
      amended || version?.known === false
        ? undefined
        : sumCharges(inTerm.filter(({ date }) => date.getTime() <= now.getTime())),
    feesFrom,
    amended,
    pending,
  };
};

/** How long after its date an invoice can be issued and still be that date's. */
const ISSUED_WITHIN_DAYS = 3;

/**
 * The invoice a billing date's charges went on, when one can be picked out
 * with confidence. Invoices don't list their lines yet, so it's a match by
 * date, and a wrong number is worse than none.
 *
 * To be the date's invoice, an invoice has to be issued on the date or in
 * the few days after, and cover a period that starts on it (fees in
 * advance) or ends on it (the period's end is inclusive, so the day before
 * counts too). Left out are void invoices, ones issued before the account
 * went onto the contract (`since`), and ones for no period or less than a
 * day, which aren't a billing period's: a one-off invoice, say.
 *
 * One whose period starts on the date wins, then one with something to pay.
 * If that still leaves two, there's no telling, and none is returned.
 */
export const invoiceForBillingDate = (
  invoices: readonly Invoice[],
  date: Date,
  { since }: { since?: Date } = {}
): Invoice | undefined => {
  const from = date.getTime();
  const day = utcDay(date);
  const dayBefore = utcDay(new Date(from - DAY_MS));
  const candidates = invoices
    .filter((invoice) => getInvoicePhase(invoice) !== 'Void')
    .flatMap((invoice) => {
      const issuedAt = validDate(invoice.metadata?.creationTimestamp)?.getTime();
      const start = validDate(invoice.spec?.period?.start);
      const end = validDate(invoice.spec?.period?.end);
      if (issuedAt === undefined || !start || !end) return [];
      if (since && issuedAt < since.getTime()) return [];
      if (end.getTime() - start.getTime() < DAY_MS) return [];
      if (issuedAt < from || issuedAt >= from + ISSUED_WITHIN_DAYS * DAY_MS) return [];
      const starts = utcDay(start) === day;
      const ends = utcDay(end) === day || utcDay(end) === dayBefore;
      if (!starts && !ends) return [];
      return [{ invoice, issuedAt, starts, hasTotal: parseAmount(invoice.status?.total) > 0 }];
    })
    .sort(
      (a, b) =>
        Number(b.starts) - Number(a.starts) ||
        Number(b.hasTotal) - Number(a.hasTotal) ||
        a.issuedAt - b.issuedAt
    );
  const [best, next] = candidates;
  if (!best) return undefined;
  const tied = next && next.starts === best.starts && next.hasTotal === best.hasTotal;
  return tied ? undefined : best.invoice;
};

/**
 * A decimal rate less a whole percent, worked out on its digits so a small
 * rate keeps every place: "0.005" less 10% is "0.0045". Anything that isn't
 * a plain decimal comes back as it is.
 */
export const discountedRate = (rate: string, percent: number): string => {
  if (!percent || !/^\d+(\.\d+)?$/.test(rate)) return rate;
  const [whole, fraction = ''] = rate.split('.');
  const places = fraction.length + 2;
  const digits = (BigInt(whole + fraction) * BigInt(100 - percent))
    .toString()
    .padStart(places + 1, '0');
  const cut = digits.length - places;
  const text = `${digits.slice(0, cut)}.${digits.slice(cut)}`.replace(/\.?0+$/, '');
  return text || '0';
};

/** One of a usage price's rates: the usage it prices, and what a unit of it costs. */
export interface UsageRateLine {
  /** Which usage: a dimension value, a tier's band, or all of it. */
  label: RateSlotLabel;
  /** The rate per unit, as a decimal string. */
  amount: string;
}

/** A usage price's rates: the lowest and highest, and each one. */
export interface UsageRateSummary {
  low: string;
  /** The same as `low` for a price with one rate. */
  high: string;
  /** Every rate, in the pricing's order: one per tier band and per dimension value. */
  lines: UsageRateLine[];
  /** Whether any of them is tiered by volume. */
  tiered: boolean;
}

type UsagePricingSpec = Parameters<typeof rateSlots>[0];

/** A usage pricing's rates less a discount, or undefined when it has none. */
const usageRateSummary = (
  spec: UsagePricingSpec,
  discount: number
): UsageRateSummary | undefined => {
  const lines = rateSlots(spec)
    .filter((slot) => slot.listAmount !== '')
    .map((slot) => ({ label: slot.label, amount: discountedRate(slot.listAmount, discount) }));
  if (lines.length === 0) return undefined;
  const byAmount = [...lines].sort((a, b) => Number(a.amount) - Number(b.amount));
  return {
    low: byAmount[0].amount,
    high: byAmount[byAmount.length - 1].amount,
    lines,
    tiered: (spec?.rates ?? []).some((rate) => (rate.tiered?.length ?? 0) > 0),
  };
};

/** One usage price the contract bills at. */
export interface UsageRateRow {
  /** The pricing's name. */
  name: string;
  label: string;
  /** The service the meter belongs to, when the pricing says. */
  serviceRef?: string;
  /** The pricing's product code, if it has one. */
  sku?: string;
  /** The list pricing a customer's own rate is based on. */
  basedOn?: string;
  /** What the rates are per, e.g. "GB". */
  unit?: string;
  /** What the customer pays per unit: the pricing's rates less its discount. */
  rate?: UsageRateSummary;
  /**
   * The list rates: those of the list pricing a customer's own rate is
   * based on, or the pricing's own before its discount. Unset when the list
   * pricing isn't among the platform's.
   */
  listRate?: UsageRateSummary;
  /** Whether the rate is the customer's own, not the list one. */
  ownRate: boolean;
  /** Percent off the rate; 0 for none. */
  discount: number;
  /**
   * How far under list the customer's rate is, in percent to one place
   * (negative when over), where each is a single rate that can be compared.
   */
  belowList?: number;
}

/**
 * The usage prices in the contract's Offer, the customer's own rates first,
 * then by name. A customer's own rate is a pricing based on a list one, whose
 * rates are given beside it; `listPricings` are the platform's pricings.
 */
export const contractUsageRates = (
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined,
  listPricings: readonly ComMiloapisBillingV1Alpha1ServicePricing[]
): UsageRateRow[] => {
  const listByName = new Map(
    listPricings.map((pricing) => [pricing.metadata?.name ?? '', pricing])
  );
  const discounts = resolveOfferServiceDiscounts(offer?.spec);
  return (offer?.spec?.servicePricings ?? [])
    .filter((snapshot) => snapshot.spec?.chargeType === 'Usage')
    .map((snapshot): UsageRateRow => {
      const spec = snapshot.spec;
      const discount = discounts.get(snapshot.name)?.percentage ?? 0;
      const basedOn = spec?.basedOn;
      const rate = usageRateSummary(spec, discount);
      const listRate = basedOn
        ? usageRateSummary(listByName.get(basedOn)?.spec, 0)
        : usageRateSummary(spec, 0);
      const comparable =
        rate && listRate && rate.lines.length === 1 && listRate.lines.length === 1
          ? { rate: Number(rate.low), list: Number(listRate.low) }
          : undefined;
      return {
        name: snapshot.name,
        label: getServicePricingDisplayName(snapshotAsPricing(snapshot)),
        serviceRef: spec?.serviceRef?.trim() || undefined,
        sku: spec?.sku?.trim() || undefined,
        basedOn: basedOn || undefined,
        unit: spec?.pricingUnit?.trim() || undefined,
        rate,
        listRate,
        ownRate: Boolean(basedOn),
        discount,
        belowList:
          comparable && comparable.list > 0
            ? Math.round((1 - comparable.rate / comparable.list) * 1000) / 10
            : undefined,
      };
    })
    .sort((a, b) => Number(b.ownRate) - Number(a.ownRate) || a.label.localeCompare(b.label));
};

/** Two schedules as one: invoices on the same date merged, in date order. */
const mergeSchedules = (...schedules: ScheduledInvoice[][]): ScheduledInvoice[] =>
  [
    ...schedules
      .flat()
      .reduce((byDate, invoice) => {
        const key = invoice.date.getTime();
        const same = byDate.get(key);
        return byDate.set(
          key,
          same
            ? withCharges(
                {
                  ...same,
                  dueDate: same.dueDate ?? invoice.dueDate,
                  billsUsage: same.billsUsage || invoice.billsUsage,
                },
                [...same.charges, ...invoice.charges]
              )
            : invoice
        );
      }, new Map<number, ScheduledInvoice>())
      .values(),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

/**
 * The contract's next invoice, as the Offer page's schedule has it: the
 * fees now on the contract, from when they took effect. While a change of
 * fees waits for its date, the version billed today still bills up to it,
 * so its charges then (a fee in arrears cut short, say) are on the same
 * invoice as the new fees' first.
 *
 * `contractOffers` are the account's contract Offers (see contractVersions).
 * While a change waits, without them, or when the version billed today
 * can't be found among them, there's no estimate: counting only the new
 * fees would leave out the earlier version's last charges.
 */
export const contractNextInvoice = ({
  account,
  contract,
  offer,
  offerName,
  contractOffers,
  now,
}: {
  account: BillingAccount;
  contract: Pick<
    ContractState,
    'startsAt' | 'started' | 'changeAt' | 'billingDay' | 'billingDayOfMonth'
  >;
  /** The Offer on the entitlement: the contract's newest version. */
  offer: ComMiloapisBillingV1Alpha1Offer | null | undefined;
  offerName: string;
  contractOffers: readonly ComMiloapisBillingV1Alpha1Offer[] | undefined;
  now: Date;
}): ScheduledInvoice | undefined => {
  const { startsAt, started } = contract;
  const invoiceDay = contractInvoiceDay(contract, account.spec?.paymentTerms);
  const term = getContractTerm(account);
  const netDays = getEffectiveNetDays(account);
  const version = contractFeesVersion({ contract, offerName, contractOffers, invoiceDay, now });
  const latest = buildContractView({
    startsAt,
    started,
    fees: accountContractFees(account, offer),
    billsUsage: account.status?.contract?.usageBilled ?? offerBillsUsage(offer),
    netDays,
    invoiceDay,
    term,
    version,
    now,
  }).schedule;
  const chain = version.pending
    ? contractVersions({ contract, offerName, contractOffers, invoiceDay })
    : undefined;
  const periods = chain ? offerVersionPeriods(chain, now) : [];
  const todayIndex = periods.findIndex((period) => period.role === 'current');
  const today = todayIndex >= 0 ? periods[todayIndex] : undefined;
  const next = periods[todayIndex + 1];
  if (version.pending && !(today && next)) return undefined;
  const earlier =
    today && next
      ? buildContractView({
          startsAt,
          started,
          fees: getContractFees(today.offer),
          billsUsage: offerBillsUsage(today.offer),
          netDays,
          invoiceDay,
          term,
          version: {
            feesFrom: today.from,
            amended: today.from > startsAt,
            pending: false,
            known: true,
          },
          until: next.from,
          now,
        }).schedule
      : [];
  return upcomingInvoices(mergeSchedules(latest, earlier), now)[0];
};
