import {
  getAccountHealth,
  type AccountHealthInputs,
  type HealthCheckKey,
  type HealthIssue,
  type HealthSeverity,
} from '@/features/billing/lib/account-health';
import {
  chargeAmounts,
  chargeDraftAddedCount,
  chargeDraftTotal,
  centsText,
  getChargeStatus,
  isChargeRemovable,
  sortChargesNewestFirst,
  type Charge,
  type ChargeDraft,
} from '@/features/billing/lib/charges';
import {
  CONTRACT_CURRENCY,
  contractBillingDay,
  contractInvoiceDay,
  discountedFeeTotal,
  draftPublishProblem,
  feeEndsAt,
  feeTotal,
  getContractFees,
  getContractState,
  getDraftBillingDay,
  getDraftStartsAt,
  OFFER_CHANGE_AT_ANNOTATION,
  offerBillsUsage,
  recurringTotals,
  type ContractFee,
  type ContractState,
} from '@/features/billing/lib/contract';
import {
  contractInvoiceSchedule,
  notableInvoices,
  upcomingInvoices,
  type ScheduledInvoice,
} from '@/features/billing/lib/contract-schedule';
import {
  getAmountOwed,
  getDaysOverdue,
  isPastDueInvoice,
  summarizeInvoices,
} from '@/features/billing/lib/invoice-summary';
import { getArrangementPhase, getArrangementStart } from '@/features/billing/lib/payment-terms';
import {
  getApplicationPhase,
  type BillingArrangementApplication,
} from '@/features/billing/lib/payment-terms-applications';
import {
  buildOrganizationNamespace,
  describeServicePricingRates,
  formatChargeTypes,
  getActiveBindingsForAccount,
  getActiveProjectBinding,
  getBillingAccountDisplayName,
  getEffectiveNetDays,
  getOfferDisplayName,
  getPaymentMethodsForAccount,
  getStripeInvoiceNumber,
  isStaleInvoice,
  orgNameFromNamespace,
  snapshotAsPricing,
  type BillingAccount,
  type BillingEntitlement,
  type Invoice,
  type PaymentMethod,
} from '@/features/billing/utils';
import type { OrgUsageDashboardData } from '@/modules/billing/usage.types';
import { billingAccountRoutes, offerRoutes } from '@/utils/config/routes.config';
import { DAY_MS } from '@/utils/helpers/time.helper';
import type { ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity } from '@openapi/activity.miloapis.com/v1alpha1';
import type {
  ComMiloapisBillingV1Alpha1BillingAccountBinding,
  ComMiloapisBillingV1Alpha1BillingArrangement,
  ComMiloapisBillingV1Alpha1CreditGrant,
  ComMiloapisBillingV1Alpha1Offer,
} from '@openapi/billing.miloapis.com/v1alpha1';

/**
 * What the assistant's billing tools return, trimmed to what an operator
 * asks about. Pure, so the shapes are tested without the API.
 */

type Condition = { type: string; status: string; reason?: string; message?: string };

const findCondition = (conditions: Condition[] | undefined, type: string) => {
  const condition = conditions?.find((c) => c.type === type);
  return condition
    ? { status: condition.status, reason: condition.reason ?? '', message: condition.message ?? '' }
    : null;
};

/**
 * Whether the account can pay and whether its invoices are paid, from the
 * conditions billing sets, plus the payment terms in effect.
 */
export function summarizeAccountStanding(account: BillingAccount) {
  const conditions = account.status?.conditions as Condition[] | undefined;
  const arrangement = account.status?.paymentArrangement;
  return {
    // PaymentReady: a usable card, or active invoice terms.
    payment: findCondition(conditions, 'PaymentReady'),
    // InvoicingReady: False with reason PastDue once the newest invoice is overdue.
    invoicing: findCondition(conditions, 'InvoicingReady'),
    paymentTerms: arrangement
      ? {
          type: arrangement.type,
          netDays: arrangement.invoice?.netDays ?? 30,
          creditLimit: arrangement.invoice?.creditLimit ?? null,
          startsAt: arrangement.startsAt ?? null,
          endsAt: arrangement.endsAt ?? null,
          // The terms last as long as the contract, and end when it stops.
          endsWithContract: arrangement.endsWithContract ?? false,
        }
      : null,
  };
}

/** One invoice, with what's owed and how overdue it is. */
export function summarizeInvoice(invoice: Invoice, now: Date) {
  const pastDue = isPastDueInvoice(invoice);
  return {
    // Billing's own name for the invoice: an internal ID.
    name: invoice.metadata?.name ?? '',
    // The number printed on the invoice, which the customer quotes, as the
    // invoices card shows it. None until the invoice is issued.
    number: getStripeInvoiceNumber(invoice) || invoice.status?.number || null,
    billingAccountName: invoice.spec?.billingAccountRef?.name ?? '',
    phase: invoice.status?.phase ?? 'Open',
    currency: invoice.status?.currencyCode ?? 'USD',
    total: invoice.status?.total ?? null,
    amountDue: getAmountOwed(invoice),
    // Credit taken off the invoice before anything was charged.
    creditsApplied: invoice.status?.creditsApplied ?? null,
    periodStart: invoice.spec?.period?.start ?? null,
    periodEnd: invoice.spec?.period?.end ?? null,
    dueDate: invoice.status?.dueDate ?? null,
    paidAt: invoice.status?.paidAt ?? null,
    daysOverdue: pastDue ? getDaysOverdue(invoice, now) : 0,
    // Stripe's hosted invoice page; links expire, so they're re-read often.
    documentUrl: invoice.status?.documentUri ?? null,
  };
}

/** Totals across invoices: outstanding, past due, and how old the debt is. */
export function summarizeInvoiceTotals(invoices: Invoice[], now: Date) {
  return { invoiceCount: invoices.length, ...summarizeInvoices(invoices, now) };
}

/** One payment terms arrangement, in effect, scheduled or ended. */
export function summarizeArrangement(
  arrangement: ComMiloapisBillingV1Alpha1BillingArrangement,
  now: Date
) {
  const invoice = arrangement.spec?.invoice;
  return {
    name: arrangement.metadata?.name ?? '',
    phase: getArrangementPhase(arrangement, now),
    type: arrangement.spec?.type ?? 'Invoice',
    netDays: invoice?.netDays ?? 30,
    creditLimit: invoice?.creditLimit ?? null,
    accountsPayableEmail: invoice?.accountsPayableEmail ?? null,
    purchaseOrderNumber: invoice?.purchaseOrderNumber ?? null,
    agreementReference: invoice?.agreementReference ?? null,
    startsAt: getArrangementStart(arrangement) ?? null,
    endsAt: arrangement.spec?.endsAt ?? null,
    // Staff-only context; never repeat it to the customer.
    reason: arrangement.spec?.reason ?? null,
  };
}

/** One payment terms application, as staff review it. */
export function summarizeApplication(application: BillingArrangementApplication, orgName: string) {
  const name = application.metadata?.name ?? '';
  const spec = application.spec;
  return {
    name,
    orgName,
    billingAccountName: spec?.billingAccountRef?.name ?? '',
    phase: getApplicationPhase(application),
    paymentOption: spec?.paymentOption ?? null,
    legalName: spec?.organization?.legalName ?? null,
    organizationType: spec?.organization?.type ?? null,
    website: spec?.organization?.website ?? null,
    estimatedMonthlySpend: spec?.invoice?.estimatedMonthlySpend ?? null,
    submittedAt: application.metadata?.creationTimestamp ?? null,
    decidedAt: application.status?.decidedAt ?? null,
    url: billingAccountRoutes.applications.detail(orgName, name),
  };
}

/**
 * When a contract starts and bills, worked out as the contract card does:
 * the billing day is the start's day of the month, or the account's invoice
 * day for a contract that bills on it.
 */
const summarizeContractDates = (
  state: ContractState,
  entitlement: BillingEntitlement,
  account: BillingAccount | undefined
) => {
  const invoiceDay = contractInvoiceDay(state, account?.spec?.paymentTerms);
  return {
    startsAt: entitlement.spec?.contract?.startsAt ?? state.startsAt.toISOString(),
    started: state.started,
    // The day of the month it bills on; shorter months bill on their last day.
    billingDay: contractBillingDay(state.startsAt, invoiceDay),
    // StartDate: every period is whole. InvoiceDay: the account's invoice
    // day, and DayOfMonth: a day of its own, so the first period is prorated.
    billingDayBasis: invoiceDay ? (state.billingDay ?? 'StartDate') : ('StartDate' as const),
    // New fees waiting for the next billing date, while a change is scheduled.
    offerChangeAt: state.changeAt
      ? (entitlement.metadata?.annotations?.[OFFER_CHANGE_AT_ANNOTATION] ?? null)
      : null,
  };
};

/**
 * A contract's term: how long it runs, what happens at the end and where it
 * is now. Billing publishes where it stands on the account; what was agreed
 * is on the entitlement, which alone names the offer after a stop. Null for
 * a contract without a term, which runs until it's changed.
 */
export function summarizeContractTerm(
  account: BillingAccount | undefined,
  entitlement: BillingEntitlement | undefined
) {
  const status = account?.status?.contract?.term;
  const spec = entitlement?.spec?.contract?.term;
  const months = status?.months ?? spec?.months;
  if (months === undefined) return null;
  const atEnd = status?.atEnd ?? spec?.atEnd ?? 'MonthToMonth';
  const offerAfter = spec?.offerAfterRef?.name ?? null;
  return {
    // The first term's length.
    months,
    // MonthToMonth: carries on at the same prices. Renew: another term of
    // renewMonths. Stop: charges stop and the account moves to offerAfter.
    atEnd,
    renewMonths: atEnd === 'Renew' ? status?.renewMonths || spec?.renewMonths || months : null,
    // InTerm, MonthToMonth or Stopped; null until billing has worked it out.
    phase: status?.phase ?? null,
    currentTermStartsAt: status?.currentTermStartsAt ?? null,
    // When the current term ends. Month to month, when the last term ended;
    // stopped, when the contract stopped.
    endsAt: status?.endsAt ?? null,
    renewals: status?.renewals ?? 0,
    // When billing starts flagging the contract for a decision.
    renewalDueAt: status?.renewalDueAt ?? null,
    // When a contract set to stop stops.
    stopsAt: status?.stopsAt ?? spec?.stopsAt ?? null,
    offerAfter,
    offerAfterUrl: offerAfter ? offerRoutes.detail(offerAfter) : null,
  };
}

/**
 * Billing's flag that a contract needs a decision: True with TermEndingSoon,
 * MonthToMonth or StopBlocked. Only contracts with a term have it.
 */
export const summarizeContractRenewal = (account: BillingAccount | undefined) =>
  findCondition(account?.status?.conditions as Condition[] | undefined, 'ContractRenewalDue');

/** The account's offer and, for a negotiated contract, its dates and term. */
export function summarizeEntitlement(
  entitlement: BillingEntitlement | undefined,
  offer: ComMiloapisBillingV1Alpha1Offer | null,
  account: BillingAccount | undefined,
  now: Date
) {
  if (!entitlement) return null;
  const offerName = entitlement.spec?.offerRef?.name ?? '';
  const state = getContractState(entitlement, now);
  return {
    offerName,
    offerDisplayName: offer ? getOfferDisplayName(offer) : offerName,
    offerUrl: offerName ? offerRoutes.detail(offerName) : null,
    contract: state
      ? {
          ...summarizeContractDates(state, entitlement, account),
          term: summarizeContractTerm(account, entitlement),
          renewalDue: summarizeContractRenewal(account),
        }
      : null,
  };
}

/** Most upcoming invoices listed for a contract. */
const MAX_UPCOMING_INVOICES = 6;
/** Most charges listed on one upcoming invoice. */
const MAX_SCHEDULE_CHARGES = 6;
/** Most fees listed for a contract; billing allows a contract twenty. */
const MAX_FEES = 20;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * One of a contract's fixed fees, as the contract card shows it. `end` is
 * when a recurring fee with periods stops, and `ended` whether it has.
 */
const summarizeContractFee = (
  fee: ContractFee,
  end: Date | undefined,
  ended: boolean,
  chargedOneTime: boolean
) => ({
  name: fee.label,
  chargeType: fee.chargeType,
  // Its last period is over, so it's no longer charged.
  ...(ended ? { ended: true } : {}),
  // A one-time fee is charged when the contract starts, so it's behind it.
  ...(fee.chargeType === 'OneTime' && chargedOneTime ? { alreadyCharged: true } : {}),
  // What the customer pays each time it's charged, after the fee's discount.
  total: discountedFeeTotal(fee),
  unitAmount: fee.amount,
  quantity: fee.quantity,
  ...(fee.pricingUnit ? { pricingUnit: fee.pricingUnit } : {}),
  ...(fee.discount ? { discountPercent: fee.discount, totalBeforeDiscount: feeTotal(fee) } : {}),
  ...(fee.chargeType === 'Recurring'
    ? {
        interval: fee.interval ?? 'monthly',
        // InAdvance: invoiced at the start of each period. InArrears: at its end.
        billingTiming: fee.billingTiming ?? 'InAdvance',
        // How many periods it runs for; null when it has no end.
        periods: fee.periods ?? null,
        endsAt: end ? isoDay(end) : null,
      }
    : {}),
  // A one-time fee's supply date, such as an install date.
  ...(fee.servicePeriod ? { supplyDate: fee.servicePeriod } : {}),
  ...(fee.serviceRef ? { service: fee.serviceRef } : {}),
  // Finance's product code. Internal: it's never on the invoice.
  ...(fee.sku ? { sku: fee.sku } : {}),
  ...(fee.description ? { description: fee.description } : {}),
});

/** When a recurring fee with periods stops, or undefined when it has no end. */
const contractFeeEnd = (
  fee: ContractFee,
  startsAt: Date | undefined,
  invoiceDay: number | undefined
) =>
  fee.chargeType === 'Recurring' && fee.periods && startsAt
    ? feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay)
    : undefined;

/**
 * A contract's fees and what the recurring ones come to each period. A fee
 * whose last period is over by `now` is still listed, marked ended, and left
 * out of the recurring totals.
 */
const summarizeContractFees = (
  offer: ComMiloapisBillingV1Alpha1Offer,
  startsAt: Date | undefined,
  invoiceDay: number | undefined,
  now: Date,
  chargedOneTime = false
) => {
  const fees = getContractFees(offer).map((fee) => {
    const end = contractFeeEnd(fee, startsAt, invoiceDay);
    return { fee, end, ended: end !== undefined && end <= now };
  });
  return {
    currency: CONTRACT_CURRENCY,
    // Each period's recurring fees still running, after their own discounts.
    recurring: recurringTotals(
      fees
        .filter(({ ended }) => !ended)
        .map(({ fee }) => ({ ...fee, amount: discountedFeeTotal(fee), quantity: 1 }))
    ),
    fees: fees
      .slice(0, MAX_FEES)
      .map(({ fee, end, ended }) => summarizeContractFee(fee, end, ended, chargedOneTime)),
    moreFees: Math.max(0, fees.length - MAX_FEES),
    // Whether usage is billed on top of the fees, at the offer's rates.
    usageBilled: offerBillsUsage(offer),
    // A discount on the whole offer, which the fee totals don't include.
    offerDiscountPercent: offer.spec?.discount?.percentage ?? null,
  };
};

const summarizeScheduledInvoice = (invoice: ScheduledInvoice) => ({
  date: isoDay(invoice.date),
  dueDate: invoice.dueDate ? isoDay(invoice.dueDate) : null,
  // The fixed charges' total; usage, when billed, comes on top.
  total: invoice.total,
  plusUsage: invoice.billsUsage,
  charges: invoice.charges.slice(0, MAX_SCHEDULE_CHARGES).map((charge) => ({
    name: charge.label,
    total: charge.total,
    ...(charge.period
      ? { periodStart: isoDay(charge.period.from), periodEnd: isoDay(charge.period.to) }
      : {}),
  })),
  moreCharges: Math.max(0, invoice.charges.length - MAX_SCHEDULE_CHARGES),
});

/** How many months past now a contract's invoice schedule reaches. */
const SCHEDULE_MONTHS_AHEAD = 12;
/** The longest schedule worked out, in months from the contract's start. */
const MAX_SCHEDULE_MONTHS = 600;

/**
 * How many months from its start a contract's schedule is worked out for, so
 * that it reaches SCHEDULE_MONTHS_AHEAD past now however old the contract
 * is. The contract card stops at 12 months from the start, which leaves a
 * contract in its second year with no invoices to come.
 */
const scheduleMonths = (startsAt: Date, now: Date) => {
  const elapsed =
    (now.getUTCFullYear() - startsAt.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - startsAt.getUTCMonth());
  return Math.min(MAX_SCHEDULE_MONTHS, Math.max(0, elapsed) + SCHEDULE_MONTHS_AHEAD);
};

/**
 * A contract in full, as the account's contract card shows it: its dates and
 * term, its fees from the published offer, and the invoices still to come.
 * `offer` is null when it couldn't be read: the fees and the schedule are
 * then null, for unknown. Null for an account without a contract.
 */
export function summarizeContract({
  account,
  entitlement,
  offer,
  now,
}: {
  account: BillingAccount;
  entitlement: BillingEntitlement | undefined;
  offer: ComMiloapisBillingV1Alpha1Offer | null;
  now: Date;
}) {
  const state = getContractState(entitlement, now);
  if (!entitlement || !state) return null;
  const invoiceDay = contractInvoiceDay(state, account.spec?.paymentTerms);
  const term = summarizeContractTerm(account, entitlement);
  // The contract card's schedule, carried on to about a year from now.
  const schedule = offer
    ? contractInvoiceSchedule({
        startsAt: state.startsAt,
        fees: getContractFees(offer),
        billsUsage: offerBillsUsage(offer),
        netDays: getEffectiveNetDays(account),
        invoiceDay,
        months: scheduleMonths(state.startsAt, now),
      })
    : [];
  const scheduleEnd = schedule[schedule.length - 1]?.date;
  // The schedule is worked out from the fees alone, so it runs past a stop:
  // a contract that stops sends nothing after it. One that has stopped
  // gives the date as its term's end.
  const stopIso = term?.stopsAt ?? (term?.phase === 'Stopped' ? term.endsAt : null);
  const stopsAt = stopIso ? new Date(stopIso) : undefined;
  const stopsInSchedule = Boolean(stopsAt && scheduleEnd && stopsAt <= scheduleEnd);
  const upcoming = upcomingInvoices(schedule, now).filter(
    (invoice) => !stopsAt || invoice.date <= stopsAt
  );
  const listed = notableInvoices(upcoming, MAX_UPCOMING_INVOICES);
  const through = stopsAt && stopsInSchedule ? stopsAt : scheduleEnd;
  return {
    ...summarizeContractDates(state, entitlement, account),
    term,
    renewalDue: summarizeContractRenewal(account),
    ...(offer
      ? summarizeContractFees(offer, state.startsAt, invoiceDay, now, state.started)
      : { fees: null, usageBilled: account.status?.contract?.usageBilled ?? null }),
    // The next invoice, and later ones that charge a one-time, quarterly or
    // annual fee. An estimate from the fees: before tax, usage and any
    // discount on the whole offer. Null, not empty, when the fees couldn't
    // be read: the invoices aren't known, which isn't the same as none.
    upcomingInvoices: offer ? listed.map(summarizeScheduledInvoice) : null,
    // The rest of the schedule: the monthly run.
    otherUpcomingInvoices: offer ? upcoming.length - listed.length : null,
    // How far the schedule was worked out: about a year from now, or the
    // contract's stop. Nothing listed after this date doesn't mean nothing
    // is invoiced.
    scheduleThrough: through ? isoDay(through) : null,
    ...(stopsAt && stopsInSchedule
      ? {
          scheduleNote:
            stopsAt <= now
              ? `The contract stopped on ${isoDay(stopsAt)}, so it sends no more invoices.`
              : `The contract stops on ${isoDay(stopsAt)}: no invoices are listed after that date, and the one on it may differ.`,
        }
      : {}),
  };
}

/**
 * A draft contract, or a draft change of a contract's fees: saved from the
 * contract editor, billing nothing until staff publish it. `draft` carries
 * the snapshot it would have once published (withDraftSnapshot), or is the
 * bare Offer when its prices couldn't be read, which leaves out the fees.
 */
export function summarizeContractDraft({
  draft,
  hasPrices,
  account,
  entitlement,
  now,
}: {
  draft: ComMiloapisBillingV1Alpha1Offer;
  hasPrices: boolean;
  account: BillingAccount;
  entitlement: BillingEntitlement | undefined;
  now: Date;
}) {
  const contract = getContractState(entitlement, now);
  // A new contract's start; a fee change keeps the contract's.
  const startsAt = contract ? undefined : getDraftStartsAt(draft);
  const billing = contract ?? getDraftBillingDay(draft);
  const invoiceDay = contractInvoiceDay(billing, account.spec?.paymentTerms);
  const feesFrom = startsAt ?? contract?.startsAt;
  return {
    name: draft.metadata?.name ?? '',
    // NewContract sets the account's contract up; FeeChange amends the one it has.
    kind: contract ? ('FeeChange' as const) : ('NewContract' as const),
    savedAt: draft.metadata?.creationTimestamp ?? null,
    startsAt: startsAt?.toISOString() ?? null,
    billingDay: feesFrom ? contractBillingDay(feesFrom, invoiceDay) : null,
    billingDayBasis: invoiceDay ? (billing.billingDay ?? 'StartDate') : ('StartDate' as const),
    // Why it can't be published as it is, so it needs editing first; null when it can.
    publishProblem: draftPublishProblem(draft, entitlement, now),
    ...(hasPrices ? summarizeContractFees(draft, feesFrom, invoiceDay, now) : { fees: null }),
  };
}

/** Most prices listed per offer before the rest are counted. */
const MAX_OFFER_PRICES = 25;

/** An offer and what it charges, from its pricing snapshots. */
export function summarizeOffer(
  offer: ComMiloapisBillingV1Alpha1Offer,
  defaultOfferName: string,
  { withPrices = false } = {}
) {
  const name = offer.metadata?.name ?? '';
  const snapshots = offer.spec?.servicePricings ?? [];
  const summary = {
    name,
    displayName: getOfferDisplayName(offer),
    launchStage: offer.spec?.launchStage ?? 'Draft',
    chargeTypes: formatChargeTypes(offer.spec?.chargeTypes ?? []),
    isDefault: name !== '' && name === defaultOfferName,
    discountPercent: offer.spec?.discount?.percentage ?? null,
    priceCount: snapshots.length,
    url: offerRoutes.detail(name),
  };
  if (!withPrices) return summary;
  return {
    ...summary,
    prices: snapshots.slice(0, MAX_OFFER_PRICES).map((snapshot) => ({
      name: snapshot.spec?.displayName || snapshot.name,
      chargeType: snapshot.spec?.chargeType,
      service: snapshot.spec?.serviceRef,
      amount: snapshot.spec?.amount ?? null,
      rates: describeServicePricingRates(snapshotAsPricing(snapshot)).map((line) =>
        line.label ? `${line.label}: ${line.prices.join(', ')}` : line.prices.join(', ')
      ),
    })),
    morePrices: Math.max(0, snapshots.length - MAX_OFFER_PRICES),
  };
}

/** Most meters listed in a usage summary, biggest spend first. */
const MAX_USAGE_METERS = 15;

/** A billing cycle's usage and spend, by meter. */
export function summarizeUsage(dashboard: OrgUsageDashboardData) {
  const { usage } = dashboard;
  const meters = usage.meters
    .filter((meter) => meter.total > 0 || (meter.spend?.amount ?? 0) > 0)
    .sort((a, b) => (b.spend?.amount ?? 0) - (a.spend?.amount ?? 0) || b.total - a.total);
  return {
    status: usage.status,
    message: usage.message ?? null,
    cycle: dashboard.selectedBillingCycle,
    cycleLabel:
      dashboard.billingCycles.find((c) => c.value === dashboard.selectedBillingCycle)?.label ??
      null,
    spend: usage.spend ?? null,
    spendError: usage.spendError ?? null,
    meters: meters.slice(0, MAX_USAGE_METERS).map((meter) => ({
      label: meter.label,
      service: meter.groupTitle ?? null,
      total: meter.total,
      unit: meter.unit ?? null,
      spend: meter.spend ?? null,
    })),
    moreMeters: Math.max(0, meters.length - MAX_USAGE_METERS),
  };
}

/** Most charges listed for an account, newest first. */
const MAX_CHARGES = 30;
/** Most charge drafts listed, and most lines of each. */
const MAX_CHARGE_DRAFTS = 5;
const MAX_DRAFT_LINES = 10;

/** Set by billing's webhook: who added the charge. */
const CHARGE_ADDED_BY_ANNOTATION = 'billing.miloapis.com/added-by';

/** Where a charge is, in words the assistant can repeat. */
const CHARGE_STATE = {
  // On the account's next invoice.
  next: 'NextInvoice',
  // On an invoice of its own, being issued.
  now: 'InvoicingNow',
  invoiced: 'Invoiced',
  // Not on an invoice yet; `waitingFor` says why.
  waiting: 'Waiting',
  // The billing provider refused it; staff remove it and add a corrected one.
  failed: 'Failed',
} as const;

/**
 * One charge staff added to the account. `invoices` are the account's, to
 * give an invoiced charge its invoice's number and document.
 */
export function summarizeCharge(charge: Charge, invoices: readonly Invoice[] = []) {
  const { spec } = charge;
  const status = getChargeStatus(charge);
  const computed = chargeAmounts(spec.quantity, spec.unitAmount ?? '', spec.discountPercent);
  const invoice =
    status.kind === 'invoiced'
      ? invoices.find((candidate) => candidate.metadata?.name === status.invoiceName)
      : undefined;
  return {
    name: charge.metadata?.name ?? '',
    // What the invoice calls it.
    description: spec.description || spec.servicePricingRef?.name || '',
    // The catalog item it's for; null for a custom charge.
    catalogItem: spec.servicePricingRef?.name ?? null,
    quantity: spec.quantity,
    unitAmount: spec.unitAmount ?? null,
    // What the price is per ("hr"); for staff, never printed on the invoice.
    pricingUnit: spec.pricingUnit || null,
    discountPercent: spec.discountPercent ?? null,
    // What's billed, after the discount and before tax, rounded to the cent.
    amount: charge.status?.amountDue ?? (computed.ok ? centsText(computed.amountDue) : null),
    currency: spec.currency ?? 'USD',
    servicePeriod: spec.servicePeriod ?? null,
    state: CHARGE_STATE[status.kind],
    // When it's invoiced, for a charge on the next invoice.
    invoiceAt: status.kind === 'next' ? (status.invoiceAt ?? null) : null,
    // An invoice-now charge's own due date, in days after its invoice is
    // sent; null when it's due by the account's payment terms.
    daysUntilDue: spec.daysUntilDue ?? null,
    // Staff can remove a charge until the provider puts it on its invoice;
    // after that a mistake is corrected with a credit note.
    removable: isChargeRemovable(charge),
    removableUntil: status.kind === 'next' ? (status.removableUntil ?? null) : null,
    invoice:
      status.kind === 'invoiced'
        ? {
            name: status.invoiceName,
            number: invoice
              ? getStripeInvoiceNumber(invoice) || invoice.status?.number || null
              : null,
            documentUrl: invoice?.status?.documentUri ?? null,
          }
        : null,
    ...(status.kind === 'waiting' && (status.reason || status.message)
      ? { waitingFor: status.reason ?? null, waitingMessage: status.message ?? null }
      : {}),
    ...(status.kind === 'failed' ? { failure: status.message ?? null } : {}),
    addedBy: charge.metadata?.annotations?.[CHARGE_ADDED_BY_ANNOTATION] ?? null,
    addedAt: charge.metadata?.creationTimestamp ?? null,
    // Staff-only context; never repeat it to the customer.
    note: spec.note?.trim() || null,
  };
}

/**
 * Charges staff are preparing and haven't sent: nothing in a draft is
 * billed. `chargeNames` are the account's charges, to tell a draft whose
 * send stopped partway.
 */
export function summarizeChargeDraft(draft: ChargeDraft, chargeNames: ReadonlySet<string>) {
  const total = chargeDraftTotal(draft);
  const lines = draft.spec.lines;
  return {
    name: draft.metadata?.name ?? '',
    savedAt: draft.metadata?.creationTimestamp ?? null,
    // When its charges would be invoiced once sent: NextInvoice or Now.
    invoiceTiming: draft.spec.invoice ?? 'NextInvoice',
    // Days after the invoice is sent that it's due; null for the account's terms.
    daysUntilDue: draft.spec.daysUntilDue ?? null,
    lineCount: lines.length,
    // Before tax; null while a line is left to its catalog item's price.
    total: total === null ? null : centsText(total),
    currency: 'USD',
    // Lines already added as charges by a send that stopped partway.
    linesAlreadyAdded: chargeDraftAddedCount(draft, chargeNames),
    lines: lines.slice(0, MAX_DRAFT_LINES).map((line) => ({
      description: line.description || line.servicePricingRef?.name || '',
      quantity: line.quantity,
      unitAmount: line.unitAmount ?? null,
      pricingUnit: line.pricingUnit || null,
      discountPercent: line.discountPercent ?? null,
      servicePeriod: line.servicePeriod ?? null,
      // Staff-only context; never repeat it to the customer.
      note: line.note?.trim() || null,
    })),
    moreLines: Math.max(0, lines.length - MAX_DRAFT_LINES),
  };
}

/** An account's charges, newest first, and its charge drafts. */
export function summarizeCharges({
  charges,
  drafts,
  invoices,
}: {
  charges: Charge[];
  drafts: ChargeDraft[];
  invoices: readonly Invoice[];
}) {
  const sorted = sortChargesNewestFirst(charges);
  const names = new Set(charges.map((charge) => charge.metadata?.name ?? ''));
  const newestDrafts = [...drafts].sort((a, b) =>
    (b.metadata?.creationTimestamp ?? '').localeCompare(a.metadata?.creationTimestamp ?? '')
  );
  return {
    chargeCount: charges.length,
    charges: sorted.slice(0, MAX_CHARGES).map((charge) => summarizeCharge(charge, invoices)),
    moreCharges: Math.max(0, sorted.length - MAX_CHARGES),
    drafts: newestDrafts
      .slice(0, MAX_CHARGE_DRAFTS)
      .map((draft) => summarizeChargeDraft(draft, names)),
    moreDrafts: Math.max(0, newestDrafts.length - MAX_CHARGE_DRAFTS),
  };
}

/**
 * BillingAccountBalance (usage.billing.miloapis.com), which the usage
 * provider works out live. It's newer than this client's generated types.
 */
export interface BillingAccountBalance {
  status?: {
    retrievedAt?: string;
    currency?: string;
    balance?: { creditRemaining?: string; amountOwed?: string };
    forecast?: {
      periodStart?: string;
      periodEnd?: string;
      estimatedSpend?: string;
      estimatedCreditUsed?: string;
      estimatedAmountDue?: string;
      estimatedCreditRemaining?: string;
    };
    grants?: Array<{
      name: string;
      amount?: string;
      used?: string;
      remaining?: string;
      expiresAt?: string;
    }>;
  };
}

/** Marks the signup credit an offer gives a new organization. */
const SIGNUP_CREDIT_LABEL = 'services.miloapis.com/credit-grant-default';

/** Most credit grants listed for an account, newest first. */
const MAX_CREDIT_GRANTS = 20;

/**
 * The account's balance, as the usage provider reports it: what's posted
 * (credit left, and what's owed on issued invoices) and a forecast of the
 * current period, not invoiced yet. Amounts are decimal strings.
 */
export function summarizeBalance(balance: BillingAccountBalance) {
  const status = balance.status;
  const forecast = status?.forecast;
  return {
    retrievedAt: status?.retrievedAt ?? null,
    currency: status?.currency ?? 'USD',
    // Credit left across every grant.
    creditRemaining: status?.balance?.creditRemaining ?? null,
    // Unpaid on invoices already issued.
    amountOwed: status?.balance?.amountOwed ?? null,
    forecast: forecast
      ? {
          periodStart: forecast.periodStart ?? null,
          periodEnd: forecast.periodEnd ?? null,
          // Usage so far this period, priced as the invoice will price it.
          estimatedSpend: forecast.estimatedSpend ?? null,
          estimatedCreditUsed: forecast.estimatedCreditUsed ?? null,
          // What would be due if the period were invoiced now.
          estimatedAmountDue: forecast.estimatedAmountDue ?? null,
          estimatedCreditRemaining: forecast.estimatedCreditRemaining ?? null,
        }
      : null,
  };
}

/**
 * One credit grant. Billing keeps no running balance on a grant: what's
 * used and left comes from the balance, when the provider serves it.
 */
export function summarizeCreditGrant(
  grant: ComMiloapisBillingV1Alpha1CreditGrant,
  balance?: BillingAccountBalance | null
) {
  const name = grant.metadata?.name ?? '';
  const ledger = balance?.status?.grants?.find((entry) => entry.name === name);
  return {
    name,
    amount: grant.spec.amount,
    currency: grant.spec.currency,
    // Promotional, Sponsorship or Goodwill.
    reason: grant.spec.reason,
    description: grant.spec.description,
    // Pending, Active, Expired, Voided or Failed.
    phase: grant.status?.phase ?? 'Pending',
    voided: grant.spec.voided,
    signupCredit: grant.metadata?.labels?.[SIGNUP_CREDIT_LABEL] === 'true',
    grantedAt: grant.metadata?.creationTimestamp ?? null,
    effectiveAt: grant.status?.effectiveAt ?? null,
    // Null when the grant never expires.
    expiresAt: grant.status?.expiresAt ?? null,
    used: ledger?.used ?? null,
    remaining: ledger?.remaining ?? null,
  };
}

/** An account's credit grants, newest first. */
export function summarizeCreditGrants(
  grants: ComMiloapisBillingV1Alpha1CreditGrant[],
  balance?: BillingAccountBalance | null
) {
  const sorted = [...grants].sort((a, b) =>
    (b.metadata?.creationTimestamp ?? '').localeCompare(a.metadata?.creationTimestamp ?? '')
  );
  return {
    grantCount: sorted.length,
    activeGrantCount: sorted.filter((grant) => grant.status?.phase === 'Active').length,
    grants: sorted.slice(0, MAX_CREDIT_GRANTS).map((grant) => summarizeCreditGrant(grant, balance)),
    moreGrants: Math.max(0, sorted.length - MAX_CREDIT_GRANTS),
  };
}

/** A value inside a double-quoted CEL string. */
const celEscape = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * The billing account Activity page's filter: billing's resources in the
 * organization's namespace, whether a person or the system changed them.
 */
export const billingActivityFilter = (orgName: string) =>
  `spec.resource.apiGroup == "billing.miloapis.com" && spec.resource.namespace == "${celEscape(buildOrganizationNamespace(orgName))}"`;

/** Most field changes listed for one activity. */
const MAX_ACTIVITY_CHANGES = 4;
/** Longest old or new value kept for a changed field. */
const MAX_CHANGE_VALUE_CHARS = 120;

const clip = (value: string | undefined) =>
  value && value.length > MAX_CHANGE_VALUE_CHARS
    ? `${value.slice(0, MAX_CHANGE_VALUE_CHARS)}…`
    : (value ?? null);

/**
 * One entry of the billing activity feed: what someone changed, or what
 * happened to a bill, in the sentence billing's activity policies wrote.
 */
export function summarizeBillingActivity(
  activity: ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity
) {
  const { spec } = activity;
  // displayName is newer than this client's generated types.
  const actor = spec.actor as typeof spec.actor & { displayName?: string };
  const changes = spec.changes ?? [];
  return {
    time: activity.metadata?.creationTimestamp ?? null,
    summary: spec.summary,
    actor: actor?.displayName || actor?.email || actor?.name || null,
    // human: someone's change. system: recorded by billing or its providers,
    // such as an invoice issued, paid or past due.
    source: spec.changeSource,
    kind: spec.resource?.kind ?? null,
    name: spec.resource?.name ?? null,
    ...(changes.length > 0
      ? {
          changes: changes.slice(0, MAX_ACTIVITY_CHANGES).map((change) => ({
            field: change.field,
            old: clip(change.old),
            new: clip(change.new),
          })),
          moreChanges: Math.max(0, changes.length - MAX_ACTIVITY_CHANGES),
        }
      : {}),
  };
}

/** Payment terms ending within this many days are pointed out, as the fleet billing overview does. */
export const PAYMENT_TERMS_ENDING_DAYS = 30;

/** An invoice, at most, is named per unusual-invoice issue. */
const MAX_ISSUE_INVOICE_NAMES = 5;

type PastDueIssue = Extract<HealthIssue, { key: 'invoicePastDue' }>;

/**
 * What needs attention on an account: the dashboard banner's issues, with
 * every past-due invoice rolled into one, and two things billing publishes
 * on the account that the banner doesn't check yet.
 */
export type AttentionIssue =
  | Exclude<HealthIssue, PastDueIssue>
  | {
      key: 'invoicePastDue';
      severity: 'error';
      invoiceCount: number;
      amount: number;
      currency: string;
      maxDaysOverdue: number;
    }
  | {
      /** Billing's ContractRenewalDue condition is True. */
      key: 'contractRenewalDue';
      severity: 'warning';
      /** TermEndingSoon, MonthToMonth or StopBlocked. */
      reason: string;
      message: string;
      termEndsAt: string | null;
      stopsAt: string | null;
    }
  | { key: 'paymentTermsEnding'; severity: 'info'; endsAt: string };

const SEVERITY_RANK: Record<HealthSeverity, number> = { error: 0, warning: 1, info: 2 };

const isPastDueIssue = (issue: HealthIssue): issue is PastDueIssue =>
  issue.key === 'invoicePastDue';

const rollUpPastDue = (issues: HealthIssue[]): AttentionIssue[] => {
  const pastDue = issues.filter(isPastDueIssue);
  const rest = issues
    .filter((issue): issue is Exclude<HealthIssue, PastDueIssue> => !isPastDueIssue(issue))
    .map((issue) =>
      issue.key === 'invoiceUnusual'
        ? { ...issue, invoiceNames: issue.invoiceNames.slice(0, MAX_ISSUE_INVOICE_NAMES) }
        : issue
    );
  if (pastDue.length === 0) return rest;
  return [
    {
      key: 'invoicePastDue',
      severity: 'error',
      invoiceCount: pastDue.length,
      amount: pastDue.reduce((sum, issue) => sum + issue.amount, 0),
      currency: pastDue[0].currency,
      maxDaysOverdue: pastDue.reduce((max, issue) => Math.max(max, issue.daysOverdue), 0),
    },
    ...rest,
  ];
};

/**
 * An account's attention issues, most severe first, from the dashboard's
 * health checks (getAccountHealth) over whatever inputs are given. Checks
 * whose input is left out, such as the usage ones, are named in
 * `notChecked` rather than passed.
 *
 * `cardChecksNeedProjects` leaves out the card checks for an account that
 * funds no project, as the fleet billing overview does: with nothing to
 * bill, a missing card isn't a problem yet.
 */
export function summarizeAccountAttention(
  inputs: AccountHealthInputs,
  { cardChecksNeedProjects = false } = {}
) {
  const { account, now } = inputs;
  const health = getAccountHealth(inputs);
  const skipCardChecks = cardChecksNeedProjects && !(account.status?.linkedProjectsCount ?? 0);
  // An invoice is unusual against the account's other invoices, so with only
  // some of them read the comparison can't be trusted either way. A past-due
  // invoice that was read is past due whatever else wasn't.
  const partialBaseline = inputs.invoicesComplete === false && inputs.invoices !== undefined;
  const issues: AttentionIssue[] = rollUpPastDue(health.issues).filter(
    (issue) =>
      !(skipCardChecks && (issue.key === 'paymentMethod' || issue.key === 'cardExpiry')) &&
      !(partialBaseline && issue.key === 'invoiceUnusual')
  );

  const renewal = summarizeContractRenewal(account);
  if (renewal?.status === 'True') {
    const term = account.status?.contract?.term;
    issues.push({
      key: 'contractRenewalDue',
      severity: 'warning',
      reason: renewal.reason,
      message: renewal.message,
      termEndsAt: term?.endsAt ?? null,
      stopsAt: term?.stopsAt ?? null,
    });
  }

  const termsEnd = account.status?.paymentArrangement?.endsAt;
  const termsEndMs = Date.parse(termsEnd ?? '');
  if (
    termsEnd &&
    termsEndMs > now.getTime() &&
    termsEndMs <= now.getTime() + PAYMENT_TERMS_ENDING_DAYS * DAY_MS
  ) {
    issues.push({ key: 'paymentTermsEnding', severity: 'info', endsAt: termsEnd });
  }

  return {
    issues: issues.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]),
    // Checks that didn't run: the tool doesn't load what they read, or it
    // read only part of it and can't tell a missing record from an unread one.
    notChecked: (
      [
        ...health.pending,
        ...(partialBaseline ? (['invoiceUnusual'] as const) : []),
      ] as HealthCheckKey[]
    )
      // Card checks left out on purpose aren't checks that failed to run.
      .filter(
        (check) => !(skipCardChecks && (check === 'paymentMethod' || check === 'cardExpiry'))
      ),
    // Checks that found nothing but saw only some of the invoices.
    incomplete: health.incomplete.filter(
      (check) => !(partialBaseline && check === 'invoiceUnusual')
    ),
  };
}

/**
 * An account's payment methods as far as a list of them can be trusted.
 * When the list was read to its end, they're all of them, and none means
 * the account has none. When it stopped early, a card that wasn't read looks
 * the same as one that doesn't exist: the methods are only trusted when the
 * account's default, the card charges land on, is among those read, and
 * otherwise undefined, which leaves the card checks unrun rather than failed.
 */
export const confirmedPaymentMethods = (
  account: BillingAccount,
  methods: PaymentMethod[],
  listComplete: boolean
): PaymentMethod[] | undefined => {
  if (listComplete) return methods;
  const defaultName = account.spec?.defaultPaymentMethodRef?.name;
  return defaultName && methods.some((method) => method.metadata?.name === defaultName)
    ? methods
    : undefined;
};

/**
 * An account's entitlement as far as a list of them can be trusted: the one
 * found, null when the list was read to its end and has none, and undefined
 * when it stopped early without one, which leaves the offer check unrun.
 */
export const confirmedEntitlement = (
  found: BillingEntitlement | undefined,
  listComplete: boolean
): BillingEntitlement | null | undefined => found ?? (listComplete ? null : undefined);

/** Most accounts listed by the fleet attention summary, worst first. */
const MAX_ATTENTION_ACCOUNTS = 40;

const accountKey = (namespace: string | undefined, name: string | undefined) =>
  `${namespace ?? ''}/${name ?? ''}`;

const groupByAccount = <T extends { metadata?: { namespace?: string } }>(
  items: readonly T[],
  accountName: (item: T) => string | undefined
): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = accountKey(item.metadata?.namespace, accountName(item));
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
};

const worstRank = (issues: readonly AttentionIssue[]) =>
  issues.reduce((rank, issue) => Math.min(rank, SEVERITY_RANK[issue.severity]), 3);

const pastDueAmount = (issues: readonly AttentionIssue[]) =>
  issues.reduce((sum, issue) => (issue.key === 'invoicePastDue' ? sum + issue.amount : sum), 0);

/**
 * Which billing accounts on the platform need attention, worst first: the
 * dashboard's checks run for every account that isn't archived, from lists
 * read across every organization. `entitlements` is undefined when the list
 * couldn't be read, which skips the offer check.
 *
 * A list that stopped before its end can't show that an account has no
 * record in it. So a missing card or offer is only reported from a list read
 * to its end; from a partial one, the account's check is left in its
 * `notChecked` instead (see confirmedPaymentMethods, confirmedEntitlement).
 */
export function summarizeFleetAttention({
  accounts,
  invoices,
  paymentMethods,
  entitlements,
  invoicesComplete,
  paymentMethodsComplete = true,
  entitlementsComplete = true,
  now,
  minSeverity = 'warning',
}: {
  accounts: BillingAccount[];
  invoices: Invoice[];
  paymentMethods: PaymentMethod[];
  entitlements?: BillingEntitlement[];
  /** False when the invoice list stopped before its end. */
  invoicesComplete: boolean;
  /** False when the payment method list stopped before its end. */
  paymentMethodsComplete?: boolean;
  /** False when the entitlement list stopped before its end. */
  entitlementsComplete?: boolean;
  now: Date;
  /** The least severe issue that puts an account on the list. */
  minSeverity?: HealthSeverity;
}) {
  const invoicesByAccount = groupByAccount(
    invoices.filter((invoice) => !isStaleInvoice(invoice)),
    (invoice) => invoice.spec?.billingAccountRef?.name
  );
  const methodsByAccount = groupByAccount(
    paymentMethods,
    (method) => method.spec?.billingAccountRef?.name
  );
  const entitlementsByAccount = entitlements
    ? groupByAccount(entitlements, (entitlement) => entitlement.spec?.billingAccountRef?.name)
    : undefined;

  const checked = accounts.filter((account) => account.status?.phase !== 'Archived');
  // How many accounts each check didn't run for.
  const notChecked: Partial<Record<HealthCheckKey, number>> = {};
  const rows = checked.map((account) => {
    const key = accountKey(account.metadata?.namespace, account.metadata?.name);
    const attention = summarizeAccountAttention(
      {
        account,
        invoices: invoicesByAccount.get(key) ?? [],
        paymentMethods: confirmedPaymentMethods(
          account,
          methodsByAccount.get(key) ?? [],
          paymentMethodsComplete
        ),
        entitlement: entitlementsByAccount
          ? confirmedEntitlement(entitlementsByAccount.get(key)?.[0], entitlementsComplete)
          : undefined,
        invoicesComplete,
        now,
      },
      { cardChecksNeedProjects: true }
    );
    for (const check of attention.notChecked) notChecked[check] = (notChecked[check] ?? 0) + 1;
    return { account, issues: attention.issues, notChecked: attention.notChecked };
  });

  // How many accounts have each issue, whatever its severity.
  const byIssue: Record<string, number> = {};
  for (const { issues } of rows) {
    for (const key of new Set(issues.map((issue) => issue.key))) {
      byIssue[key] = (byIssue[key] ?? 0) + 1;
    }
  }

  const flagged = rows
    .filter(({ issues }) => worstRank(issues) <= SEVERITY_RANK[minSeverity])
    .sort(
      (a, b) =>
        worstRank(a.issues) - worstRank(b.issues) ||
        pastDueAmount(b.issues) - pastDueAmount(a.issues) ||
        b.issues.length - a.issues.length
    );

  return {
    checkedAccounts: checked.length,
    flaggedAccounts: flagged.length,
    minSeverity,
    byIssue,
    accounts: flagged.slice(0, MAX_ATTENTION_ACCOUNTS).map(({ account, issues, notChecked }) => {
      const orgName = orgNameFromNamespace(account.metadata?.namespace);
      const name = account.metadata?.name ?? '';
      return {
        orgName,
        billingAccountName: name,
        displayName: getBillingAccountDisplayName(account),
        phase: account.status?.phase ?? 'Provisioning',
        linkedProjects: account.status?.linkedProjectsCount ?? 0,
        issues,
        // Checks that didn't run for this account, so say nothing about it.
        notChecked,
        url: billingAccountRoutes.detail(orgName, name),
      };
    }),
    moreAccounts: Math.max(0, flagged.length - MAX_ATTENTION_ACCOUNTS),
    // How many of the checked accounts each check didn't run for. The usage
    // checks run for none: usage isn't loaded here. A card or offer check
    // didn't run where a list stopped before reaching the account's record.
    notChecked,
    // Finding nothing in some of the invoices isn't a pass.
    invoicesComplete,
  };
}

/** A project of an organization, as the overview reads it. */
export interface OverviewProject {
  name: string;
  displayName: string;
}

/**
 * Something an operator should act on in an organization: an account's
 * attention issue, or a gap the overview finds itself.
 */
export type OverviewAction =
  | (AttentionIssue & { billingAccountName: string; billingAccountUrl: string })
  | { key: 'noBillingAccount'; severity: 'warning'; projectCount: number }
  | { key: 'projectsWithoutBillingAccount'; severity: 'warning'; projects: string[] };

/** Most projects named in one projectsWithoutBillingAccount action. */
const MAX_UNBOUND_PROJECT_NAMES = 10;

const actionPastDue = (action: OverviewAction) =>
  action.key === 'invoicePastDue' ? action.amount : 0;

const byUrgency = (a: OverviewAction, b: OverviewAction) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || actionPastDue(b) - actionPastDue(a);

/**
 * One organization's billing at a glance: each account that isn't archived
 * with its standing, offer or contract and attention issues, which account
 * funds each project, and a list of what needs doing, most urgent first.
 *
 * The account checks are the billing account dashboard's (as getBillingAccount
 * runs them). A list that couldn't be read is passed as undefined, and a
 * list that stopped before its end says so, so the checks it feeds are left
 * in `notChecked` instead of passing or failing.
 */
export function summarizeOrganizationOverview({
  orgName,
  accounts,
  bindings,
  paymentMethods,
  entitlements,
  offers,
  invoices,
  projects,
  accountsComplete = true,
  bindingsComplete = true,
  paymentMethodsComplete = true,
  entitlementsComplete = true,
  invoicesComplete = true,
  now,
}: {
  orgName: string;
  accounts: BillingAccount[];
  /** False when the accounts stopped before their end, so a live account may be missing. */
  accountsComplete?: boolean;
  /** Undefined when the bindings couldn't be read. */
  bindings?: ComMiloapisBillingV1Alpha1BillingAccountBinding[];
  /** False when the bindings stopped before their end, so a missing binding proves nothing. */
  bindingsComplete?: boolean;
  paymentMethods?: PaymentMethod[];
  entitlements?: BillingEntitlement[];
  /** The offers the entitlements point at, by name. */
  offers: ReadonlyMap<string, ComMiloapisBillingV1Alpha1Offer>;
  invoices?: Invoice[];
  /** Undefined when the projects couldn't be read. */
  projects?: OverviewProject[];
  paymentMethodsComplete?: boolean;
  entitlementsComplete?: boolean;
  invoicesComplete?: boolean;
  now: Date;
}) {
  const live = accounts.filter((account) => account.status?.phase !== 'Archived');

  const billingAccounts = live.map((account) => {
    const name = account.metadata?.name ?? '';
    const entitlement = entitlements?.find((e) => e.spec?.billingAccountRef?.name === name);
    const offerName = entitlement?.spec?.offerRef?.name;
    const attention = summarizeAccountAttention({
      account,
      invoices: invoices
        ?.filter((invoice) => !isStaleInvoice(invoice))
        .filter((invoice) => invoice.spec?.billingAccountRef?.name === name),
      paymentMethods: paymentMethods
        ? confirmedPaymentMethods(
            account,
            getPaymentMethodsForAccount(paymentMethods, name),
            paymentMethodsComplete
          )
        : undefined,
      entitlement: entitlements
        ? confirmedEntitlement(entitlement, entitlementsComplete)
        : undefined,
      invoicesComplete,
      now,
    });
    return {
      name,
      displayName: getBillingAccountDisplayName(account),
      phase: account.status?.phase ?? 'Provisioning',
      currencyCode: account.spec?.currencyCode ?? 'USD',
      // Counted from the bindings when they were read in full, else billing's
      // own count; null when neither is known, never a guessed zero.
      linkedProjectCount:
        bindings && bindingsComplete
          ? getActiveBindingsForAccount(bindings, name).length
          : (account.status?.linkedProjectsCount ?? null),
      standing: summarizeAccountStanding(account),
      offer: summarizeEntitlement(
        entitlement,
        (offerName && offers.get(offerName)) || null,
        account,
        now
      ),
      issues: attention.issues,
      notChecked: attention.notChecked,
      url: billingAccountRoutes.detail(orgName, name),
    };
  });

  const displayNames = new Map(billingAccounts.map((a) => [a.name, a.displayName]));
  const projectRows = projects?.map((project) => {
    const bound = bindings
      ? getActiveProjectBinding(bindings, project.name)?.spec?.billingAccountRef?.name
      : undefined;
    // null only when the whole list of bindings was read and none funds the project.
    const accountName = bound ?? (bindings && bindingsComplete ? null : undefined);
    return {
      name: project.name,
      displayName: project.displayName,
      // undefined: the bindings couldn't be read in full, so it isn't known.
      billingAccountName: accountName,
      billingAccountDisplayName: accountName ? (displayNames.get(accountName) ?? null) : null,
      url: `/customers/projects/${encodeURIComponent(project.name)}`,
    };
  });

  const unbound = (projectRows ?? []).filter((project) => project.billingAccountName === null);
  const gaps: OverviewAction[] =
    // An account list cut short may have the live account on a later page.
    projects && projects.length > 0 && live.length === 0 && accountsComplete
      ? [{ key: 'noBillingAccount', severity: 'warning', projectCount: projects.length }]
      : unbound.length > 0
        ? [
            {
              key: 'projectsWithoutBillingAccount',
              severity: 'warning',
              projects: unbound.slice(0, MAX_UNBOUND_PROJECT_NAMES).map((p) => p.name),
            },
          ]
        : [];

  const needsAction: OverviewAction[] = [
    ...billingAccounts.flatMap((account) =>
      account.issues.map((issue) => ({
        ...issue,
        billingAccountName: account.name,
        billingAccountUrl: account.url,
      }))
    ),
    ...gaps,
  ].sort(byUrgency);

  return {
    billingAccounts,
    archivedAccountCount: accounts.length - live.length,
    projects: projectRows ?? null,
    unboundProjectCount: unbound.length,
    needsAction,
    // Whole checks that couldn't run for the organization: which accounts
    // fund which projects needs the bindings and the projects, and whether the
    // organization has a billing account at all needs every account.
    notChecked: [
      ...(bindings && bindingsComplete ? [] : (['projectBindings'] as const)),
      ...(accountsComplete ? [] : (['billingAccounts'] as const)),
      ...(projects ? [] : (['projects'] as const)),
    ],
  };
}

/** Billing flags a contract this many days before its term ends (its ContractRenewalNotice). */
export const CONTRACT_RENEWAL_NOTICE_DAYS = 90;

/** Most contracts listed across the platform. */
const MAX_CONTRACTS = 50;

/** Why a contract is on the list of those needing a decision. */
export type ContractDueReason =
  /** Billing's ContractRenewalDue condition, by its reason. */
  | 'TermEndingSoon'
  | 'MonthToMonth'
  | 'StopBlocked'
  /** The current term ends within the window. */
  | 'TermEnding'
  /** The contract is set to stop within the window. */
  | 'Stopping'
  /** A recurring fee's last period ends within the window. */
  | 'FeeEnding';

const withinWindow = (iso: string | undefined | null, now: Date, days: number) => {
  const ms = Date.parse(iso ?? '');
  return !Number.isNaN(ms) && ms > now.getTime() && ms <= now.getTime() + days * DAY_MS;
};

/**
 * A term without the offer after a stop. That's on the entitlement, which the
 * fleet list doesn't read, so it's left out rather than given as none.
 */
const withoutOfferAfter = (term: ReturnType<typeof summarizeContractTerm>) => {
  if (!term) return null;
  const { offerAfter, offerAfterUrl, ...rest } = term;
  return rest;
};

/**
 * One account's contract for the fleet list, from what billing publishes on
 * the account (status.contract), and why it's due, if it is.
 */
export function summarizeFleetContract(account: BillingAccount, now: Date, withinDays: number) {
  const contract = account.status?.contract;
  if (!contract) return null;
  const orgName = orgNameFromNamespace(account.metadata?.namespace);
  const name = account.metadata?.name ?? '';
  const term = withoutOfferAfter(summarizeContractTerm(account, undefined));
  const renewal = summarizeContractRenewal(account);
  const discounts = new Map(
    (account.status?.discounts ?? []).map((discount) => [discount.name, discount.percentage])
  );
  const fees = contract.fees ?? [];
  // A fee with no end, or whose last period isn't over yet.
  const isRunning = (fee: (typeof fees)[number]) =>
    !fee.endsAt || Date.parse(fee.endsAt) > now.getTime();
  // The recurring fee that ends first, of those still running.
  const nextFeeEnd = fees
    .filter((fee) => fee.endsAt && isRunning(fee))
    .sort((a, b) => (a.endsAt ?? '').localeCompare(b.endsAt ?? ''))[0];

  const reasons: ContractDueReason[] = [];
  if (renewal?.status === 'True') reasons.push(renewal.reason as ContractDueReason);
  if (term?.phase !== 'Stopped') {
    if (withinWindow(term?.stopsAt, now, withinDays)) reasons.push('Stopping');
    else if (
      term?.phase === 'InTerm' &&
      !reasons.includes('TermEndingSoon') &&
      withinWindow(term.endsAt, now, withinDays)
    ) {
      reasons.push('TermEnding');
    }
    if (withinWindow(nextFeeEnd?.endsAt, now, withinDays)) reasons.push('FeeEnding');
  }

  // The date the reasons point at, soonest first, to sort by.
  const dueDates = [
    reasons.includes('Stopping') ? term?.stopsAt : undefined,
    reasons.some((reason) => reason === 'TermEnding' || reason === 'TermEndingSoon')
      ? term?.endsAt
      : undefined,
    reasons.includes('FeeEnding') ? nextFeeEnd?.endsAt : undefined,
  ].filter((date): date is string => Boolean(date));

  return {
    orgName,
    billingAccountName: name,
    displayName: getBillingAccountDisplayName(account),
    startsAt: contract.startsAt,
    started: Date.parse(contract.startsAt) <= now.getTime(),
    billingDay: contract.billingDayOfMonth,
    term,
    renewalDue: renewal,
    // Each period's recurring fees still running, after their own discounts:
    // a fee whose last period is over is no longer charged.
    recurring: recurringTotals(
      fees.filter(isRunning).map((fee) => ({
        chargeType: fee.chargeType,
        interval: fee.interval,
        quantity: 1,
        amount: discountedFeeTotal({
          chargeType: fee.chargeType,
          amount: Number.parseFloat(fee.amount),
          quantity: fee.quantity,
          discount: discounts.get(fee.name) || undefined,
        }),
      }))
    ),
    usageBilled: contract.usageBilled ?? false,
    nextFeeEnd: nextFeeEnd?.endsAt
      ? { name: nextFeeEnd.displayName || nextFeeEnd.name, endsAt: nextFeeEnd.endsAt }
      : null,
    dueReasons: reasons,
    dueDate: dueDates.sort()[0] ?? null,
    url: billingAccountRoutes.detail(orgName, name),
  };
}

/**
 * The platform's contracts: by default those needing a decision (billing's
 * renewal flag, a term or fee ending or a stop within `withinDays`), soonest
 * first; with `all`, every contract.
 */
export function summarizeFleetContracts(
  accounts: BillingAccount[],
  now: Date,
  { withinDays = CONTRACT_RENEWAL_NOTICE_DAYS, all = false } = {}
) {
  const contracts = accounts.flatMap((account) => {
    const row = summarizeFleetContract(account, now, withinDays);
    return row ? [row] : [];
  });
  const due = contracts.filter((contract) => contract.dueReasons.length > 0);
  // Due ones first, by the date they're due; a contract already month to
  // month has no date and comes before them.
  const listed = (all ? contracts : due).sort(
    (a, b) =>
      Number(b.dueReasons.length > 0) - Number(a.dueReasons.length > 0) ||
      (a.dueDate ?? '').localeCompare(b.dueDate ?? '') ||
      a.startsAt.localeCompare(b.startsAt)
  );
  return {
    contractCount: contracts.length,
    dueCount: due.length,
    withinDays,
    // Contracts without a term run until they're changed, so only a fee's
    // end can put one on the list.
    withoutTerm: contracts.filter((contract) => !contract.term).length,
    contracts: listed.slice(0, MAX_CONTRACTS),
    moreContracts: Math.max(0, listed.length - MAX_CONTRACTS),
  };
}
