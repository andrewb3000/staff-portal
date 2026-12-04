import {
  billingCycleTerms,
  CONTRACT_BILLING_ACCOUNT_LABEL,
  CONTRACT_BILLING_DAY_ANNOTATION,
  CONTRACT_BILLING_DAY_OF_MONTH_ANNOTATION,
  CONTRACT_STARTED_ANNOTATION,
  CONTRACT_STARTS_AT_ANNOTATION,
  draftPublishProblem,
  isContractDraft,
  withDraftSnapshot,
  OFFER_CHANGE_AT_ANNOTATION,
  contractOfferPlan,
  contractResourceNames,
  contractStartFromDate,
  contractFirstInvoiceTotal,
  contractInvoiceDay,
  contractStartProblem,
  discountedFeeTotal,
  discountText,
  feeEndsAt,
  firstInvoiceTotal,
  firstPeriodCharge,
  firstPeriodEnd,
  feeEndedBefore,
  getDraftBillingDay,
  hasFeesInArrears,
  getContractFees,
  getContractFirstInvoice,
  getContractState,
  getUsagePricingRefs,
  isContractResource,
  localDateForUtcDay,
  MAX_CONTRACT_FEES,
  monthlyTotal,
  parseAmount,
  parseDiscount,
  parsePeriods,
  recurringTotals,
  toPricingAmount,
  nextBillingDate,
} from './contract';
import type {
  ComMiloapisBillingV1Alpha1BillingEntitlement,
  ComMiloapisBillingV1Alpha1Offer,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

type Snapshot = NonNullable<
  NonNullable<ComMiloapisBillingV1Alpha1Offer['spec']>['servicePricings']
>[number];

const now = new Date('2026-11-03T15:04:05Z');

type ServicePricingRef = NonNullable<
  NonNullable<ComMiloapisBillingV1Alpha1Offer['spec']>['servicePricingRefs']
>[number];

const offer = (
  servicePricings: Snapshot[],
  refs: ServicePricingRef[] = servicePricings.map((s) => ({
    name: s.name,
    namespace: 'milo-system',
  }))
) =>
  ({
    metadata: { name: 'contract' },
    spec: {
      chargeTypes: [...new Set(servicePricings.map((s) => s.spec.chargeType))],
      launchStage: 'GA',
      servicePricingRefs: refs,
      servicePricings,
    },
  }) as ComMiloapisBillingV1Alpha1Offer;

const fixed = (
  name: string,
  chargeType: 'OneTime' | 'Recurring',
  amount: string,
  displayName?: string
): Snapshot => ({
  name,
  spec: { chargeType, currency: 'USD', serviceRef: 'bare-metal.miloapis.com', amount, displayName },
});

const usage = (name: string): Snapshot => ({
  name,
  spec: { chargeType: 'Usage', currency: 'USD', serviceRef: 'compute.miloapis.com' },
});

const entitlement = (
  startsAt: string | undefined,
  extra: Partial<ComMiloapisBillingV1Alpha1BillingEntitlement> = {}
) =>
  ({
    metadata: { name: 'acme', ...extra.metadata },
    spec: {
      billingAccountRef: { name: 'acme' },
      offerRef: { name: 'contract' },
      ...(startsAt ? { contract: { startsAt } } : {}),
    },
    status: extra.status,
  }) as ComMiloapisBillingV1Alpha1BillingEntitlement;

describe('discounts', () => {
  it("reads a typed discount, and shows a ref's", () => {
    expect(parseDiscount('25')).toBe(25);
    expect(parseDiscount('0')).toBeUndefined();
    expect(parseDiscount('')).toBeUndefined();
    expect(discountText(25)).toBe('25');
    expect(discountText(undefined)).toBe('');
  });

  it("takes a fee's discount off its total, to the cent", () => {
    expect(discountedFeeTotal({ chargeType: 'Recurring', amount: 300, quantity: 4 })).toBe(1200);
    expect(
      discountedFeeTotal({ chargeType: 'Recurring', amount: 300, quantity: 4, discount: 25 })
    ).toBe(900);
    expect(discountedFeeTotal({ chargeType: 'OneTime', amount: 99.99, discount: 33 })).toBe(66.99);
  });
});

describe('billingCycleTerms', () => {
  const terms = { invoiceDayOfMonth: 1, invoiceFrequency: 'Quarterly' as const };
  const startsAt = new Date('2026-11-10T00:00:00Z');

  it("uses a started contract's start day, monthly", () => {
    expect(billingCycleTerms(terms, { startsAt, started: true })).toEqual({
      invoiceDayOfMonth: 10,
      invoiceFrequency: 'Monthly',
    });
  });

  it("uses the account's invoice day for a contract billed on it", () => {
    expect(billingCycleTerms(terms, { startsAt, started: true, billingDay: 'InvoiceDay' })).toEqual(
      { invoiceDayOfMonth: 1, invoiceFrequency: 'Monthly' }
    );
  });

  it("uses a contract's own day when it bills on one", () => {
    expect(
      billingCycleTerms(terms, {
        startsAt,
        started: true,
        billingDay: 'DayOfMonth',
        billingDayOfMonth: 20,
      })
    ).toEqual({ invoiceDayOfMonth: 20, invoiceFrequency: 'Monthly' });
  });

  it("keeps the account's terms before the contract starts, or without one", () => {
    expect(billingCycleTerms(terms, { startsAt, started: false })).toBe(terms);
    expect(billingCycleTerms(terms, null)).toBe(terms);
  });
});

describe('isContractResource', () => {
  it('spots contract offers and fees by label or name', () => {
    expect(
      isContractResource({
        metadata: {
          name: 'acme-fees',
          labels: { 'billing.miloapis.com/contract-billing-account': 'acme' },
        },
      })
    ).toBe(true);
    expect(isContractResource({ metadata: { name: 'contract-acme-20261103-fee-1' } })).toBe(true);
    expect(isContractResource({ metadata: { name: 'payg' } })).toBe(false);
    expect(isContractResource({})).toBe(false);
  });
});

describe('contractStartFromDate', () => {
  it('keeps the calendar day picked, at midnight UTC', () => {
    // A local midnight anywhere in the world is still 18 November.
    expect(contractStartFromDate(new Date(2026, 10, 18)).toISOString()).toBe(
      '2026-11-18T00:00:00.000Z'
    );
  });
});

describe('localDateForUtcDay', () => {
  it('shows the UTC calendar day in the browser, and maps back to it', () => {
    const utcDay = new Date('2026-11-18T00:00:00Z');
    const local = localDateForUtcDay(utcDay);
    expect([local.getFullYear(), local.getMonth(), local.getDate()]).toEqual([2026, 10, 18]);
    expect(contractStartFromDate(local).toISOString()).toBe(utcDay.toISOString());
  });
});

describe('contractStartProblem', () => {
  it('accepts up to 31 days back, today and up to a year ahead', () => {
    expect(contractStartProblem(new Date('2026-10-03T00:00:00Z'), now)).toBeNull();
    expect(contractStartProblem(new Date('2026-11-02T00:00:00Z'), now)).toBeNull();
    expect(contractStartProblem(new Date('2026-11-03T00:00:00Z'), now)).toBeNull();
    expect(contractStartProblem(new Date('2027-11-03T00:00:00Z'), now)).toBeNull();
  });

  it('refuses more than 31 days back and more than a year ahead', () => {
    expect(contractStartProblem(new Date('2026-10-02T00:00:00Z'), now)).toBe('past');
    expect(contractStartProblem(new Date('2027-11-06T00:00:00Z'), now)).toBe('too-far');
  });
});

describe('getContractState', () => {
  it('is null without a contract', () => {
    expect(getContractState(entitlement(undefined), now)).toBeNull();
    expect(getContractState(null, now)).toBeNull();
  });

  it('reads a contract billed on a day of its own', () => {
    const own = entitlement('2026-12-03T00:00:00Z');
    own.spec!.contract = { ...own.spec!.contract!, billingDay: 'DayOfMonth', billingDayOfMonth: 1 };
    const state = getContractState(own, now);
    expect(state).toMatchObject({ billingDay: 'DayOfMonth', billingDayOfMonth: 1 });
    expect(contractInvoiceDay(state, { invoiceDayOfMonth: 15 })).toBe(1);
    expect(contractInvoiceDay({ billingDay: 'InvoiceDay' }, { invoiceDayOfMonth: 15 })).toBe(15);
    expect(contractInvoiceDay({ billingDay: 'StartDate' }, { invoiceDayOfMonth: 15 })).toBe(
      undefined
    );
  });

  it('has not started before its start date', () => {
    const state = getContractState(entitlement('2026-12-01T00:00:00Z'), now);
    expect(state?.started).toBe(false);
    expect(state?.startsAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('has started once the provider says so, or its day has come', () => {
    expect(getContractState(entitlement('2026-11-03T00:00:00Z'), now)?.started).toBe(true);
    const marked = entitlement('2026-12-01T00:00:00Z', {
      metadata: { annotations: { [CONTRACT_STARTED_ANNOTATION]: '2026-12-01T00:00:00Z' } },
    });
    expect(getContractState(marked, now)?.started).toBe(true);
  });

  it('reports a scheduled amendment only while the provider holds it', () => {
    const scheduled = entitlement('2026-10-18T00:00:00Z', {
      metadata: { annotations: { [OFFER_CHANGE_AT_ANNOTATION]: '2026-11-18T00:00:00Z' } },
      status: {
        conditions: [
          {
            type: 'OpenMeterSubscriptionSynced',
            status: 'True',
            reason: 'OfferChangeScheduled',
            message: '',
            lastTransitionTime: '2026-11-03T00:00:00Z',
          },
        ],
      },
    });
    expect(getContractState(scheduled, now)?.changeAt?.toISOString()).toBe(
      '2026-11-18T00:00:00.000Z'
    );

    const done = { ...scheduled, status: { conditions: [] } };
    expect(getContractState(done, now)?.changeAt).toBeUndefined();
  });
});

describe('getContractFees', () => {
  it('lists the fixed fees, setup fee first, without usage', () => {
    const fees = getContractFees(
      offer([
        fixed('monthly', 'Recurring', '1000.00', 'Dedicated server'),
        usage('cpu'),
        fixed('setup', 'OneTime', '1500.00'),
      ])
    );
    expect(fees.map((f) => [f.name, f.label, f.amount, f.quantity])).toEqual([
      ['setup', 'setup', 1500, 1],
      ['monthly', 'Dedicated server', 1000, 1],
    ]);
  });

  it("reads each fee's tax, if its pricing has one", () => {
    const rack = fixed('rack', 'Recurring', '1000.00');
    rack.spec.tax = { code: 'txcd_10103001' };
    const relay = fixed('relay', 'Recurring', '50.00');
    relay.spec.tax = { taxable: false };
    const [first, second, third] = getContractFees(
      offer([rack, relay, fixed('ports', 'Recurring', '300.00')])
    );
    expect(first.tax).toEqual({ code: 'txcd_10103001' });
    expect(second.tax).toEqual({ taxable: false });
    expect(third.tax).toBeUndefined();
  });

  it("reads each fee's quantity, unit and service, if any", () => {
    const ports = fixed('ports', 'Recurring', '300.00', 'Cross connect');
    ports.quantity = 4;
    ports.spec.pricingUnit = 'port';
    delete ports.spec.serviceRef;
    const [fee] = getContractFees(offer([ports]));
    expect(fee).toMatchObject({ amount: 300, quantity: 4, pricingUnit: 'port' });
    expect(fee.serviceRef).toBeUndefined();
  });

  it("reads a recurring fee's interval and timing, in advance when the snapshot has none", () => {
    const support = fixed('support', 'Recurring', '6000.00', 'Support');
    support.spec.interval = 'annual';
    support.billingTiming = 'InArrears';
    const [setup, rack, annual] = getContractFees(
      offer([fixed('setup', 'OneTime', '500.00'), fixed('rack', 'Recurring', '1000.00'), support])
    );
    expect(setup.interval).toBeUndefined();
    expect(setup.billingTiming).toBeUndefined();
    expect(rack).toMatchObject({ interval: 'monthly', billingTiming: 'InAdvance' });
    expect(annual).toMatchObject({ interval: 'annual', billingTiming: 'InArrears' });
  });
});

describe('getUsagePricingRefs', () => {
  it('keeps the usage refs with their discounts', () => {
    const refs = getUsagePricingRefs(
      offer(
        [usage('cpu'), fixed('setup', 'OneTime', '10')],
        [
          { name: 'cpu', namespace: 'milo-system', discount: { percentage: 10 } },
          { name: 'setup', namespace: 'milo-system' },
        ]
      )
    );
    expect(refs).toEqual([{ name: 'cpu', namespace: 'milo-system', discount: { percentage: 10 } }]);
  });
});

describe('contractOfferPlan', () => {
  const usageRefs = [{ name: 'cpu', namespace: 'milo-system' }];

  it('bundles the fees in order and, when asked, usage', () => {
    expect(
      contractOfferPlan({
        namespace: 'milo-system',
        fees: [
          { name: 'servers', chargeType: 'Recurring' },
          { name: 'install', chargeType: 'OneTime' },
          { name: 'compute', chargeType: 'Recurring' },
        ],
        usageRefs,
      })
    ).toEqual({
      chargeTypes: ['OneTime', 'Recurring', 'Usage'],
      servicePricingRefs: [
        { name: 'servers', namespace: 'milo-system' },
        { name: 'install', namespace: 'milo-system' },
        { name: 'compute', namespace: 'milo-system' },
        { name: 'cpu', namespace: 'milo-system' },
      ],
    });
  });

  it("sets a recurring fee's renewals, never a one-time fee's", () => {
    const plan = contractOfferPlan({
      namespace: 'milo-system',
      fees: [
        { name: 'promo', chargeType: 'Recurring', periods: 3 },
        { name: 'rack', chargeType: 'Recurring' },
        { name: 'setup', chargeType: 'OneTime', periods: 3 },
      ],
      usageRefs: [],
    });
    expect(plan.servicePricingRefs).toEqual([
      { name: 'promo', namespace: 'milo-system', periods: 3 },
      { name: 'rack', namespace: 'milo-system' },
      { name: 'setup', namespace: 'milo-system' },
    ]);
  });

  it("sets a recurring fee's timing, never a one-time fee's", () => {
    const plan = contractOfferPlan({
      namespace: 'milo-system',
      fees: [
        { name: 'rack', chargeType: 'Recurring', billingTiming: 'InAdvance' },
        { name: 'ports', chargeType: 'Recurring', billingTiming: 'InArrears' },
        { name: 'setup', chargeType: 'OneTime', billingTiming: 'InArrears' },
      ],
      usageRefs: [],
    });
    expect(plan.servicePricingRefs).toEqual([
      { name: 'rack', namespace: 'milo-system', billingTiming: 'InAdvance' },
      { name: 'ports', namespace: 'milo-system', billingTiming: 'InArrears' },
      { name: 'setup', namespace: 'milo-system' },
    ]);
  });

  it('sets a quantity on fees charged more than once', () => {
    const plan = contractOfferPlan({
      namespace: 'milo-system',
      fees: [
        { name: 'servers', chargeType: 'Recurring', quantity: 3 },
        { name: 'support', chargeType: 'Recurring', quantity: 1 },
      ],
      usageRefs: [],
    });
    expect(plan.servicePricingRefs).toEqual([
      { name: 'servers', namespace: 'milo-system', quantity: 3 },
      { name: 'support', namespace: 'milo-system' },
    ]);
  });

  it('lists only the charge types it has', () => {
    const plan = contractOfferPlan({
      namespace: 'milo-system',
      fees: [{ name: 'servers', chargeType: 'Recurring' }],
      usageRefs: [],
    });
    expect(plan.chargeTypes).toEqual(['Recurring']);
  });
});

describe('contractResourceNames', () => {
  it('derives valid, unique names from the account', () => {
    const names = contractResourceNames('Acme_Corp.Billing', now);
    expect(names.offer).toBe('contract-acme-corp-billing-20261103150405');
    expect(names.fee(0)).toBe('contract-acme-corp-billing-20261103150405-fee-1');
  });

  it('keeps long account names within 63 characters', () => {
    const { fee } = contractResourceNames('a'.repeat(80), now);
    expect(fee(MAX_CONTRACT_FEES - 1).length).toBeLessThanOrEqual(63);
  });
});

describe('first invoice', () => {
  const fee = (amount: number, interval?: 'quarterly' | 'annual') => ({
    chargeType: 'Recurring' as const,
    amount,
    ...(interval ? { interval } : {}),
  });

  it('charges from the start, not from when the contract is saved', () => {
    const startsAt = new Date('2026-11-03T00:00:00Z');
    const fees = [{ chargeType: 'OneTime' as const, amount: 20000 }, fee(2000)];
    // Saved that afternoon: still a whole month from the start day.
    expect(contractFirstInvoiceTotal(fees, startsAt, new Date('2026-11-03T14:33:42Z'))).toBe(22000);
  });

  it('charges part of the month to the 1st for a contract billed on the 1st', () => {
    // 29 of December's 31 days.
    const startsAt = new Date('2026-12-03T00:00:00Z');
    expect(contractFirstInvoiceTotal([fee(3100)], startsAt, startsAt, 1)).toBe(2900);
    // Saved later that day, it's the same.
    expect(
      contractFirstInvoiceTotal([fee(3100)], startsAt, new Date('2026-12-03T18:20:00Z'), 1)
    ).toBe(2900);
  });

  it('charges a part quarter to the next quarter day for a quarterly fee', () => {
    // 3 December to 1 January is 29 of the quarter's 92 days.
    const startsAt = new Date('2026-12-03T00:00:00Z');
    expect(contractFirstInvoiceTotal([fee(9200, 'quarterly')], startsAt, startsAt, 1)).toBe(2900);
  });

  it('charges a start that has passed up to the first billing date after it is saved', () => {
    // From 15 November, billed on the 1st, saved 3 December: 16 of
    // November's 30 days, and all of December.
    const startsAt = new Date('2026-11-15T00:00:00Z');
    const saved = new Date('2026-12-03T10:00:00Z');
    expect(contractFirstInvoiceTotal([fee(3000)], startsAt, saved, 1)).toBe(4600);
    expect(firstPeriodEnd(startsAt, 1, 1, saved).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    // Billed on its start day, saved before the 15th: one whole month.
    expect(contractFirstInvoiceTotal([fee(3000)], startsAt, saved)).toBe(3000);
    // Saved after the 15th: two.
    expect(contractFirstInvoiceTotal([fee(3000)], startsAt, new Date('2026-12-16T00:00:00Z'))).toBe(
      6000
    );
  });

  it('charges a fee with renewals no further than the end of its last period', () => {
    // A one-month fee from 31 January ends 28 February; saved 3 March, the
    // first billing date after would be 31 March.
    const startsAt = new Date('2027-01-31T00:00:00Z');
    const saved = new Date('2027-03-03T10:00:00Z');
    expect(contractFirstInvoiceTotal([{ ...fee(100), periods: 1 }], startsAt, saved)).toBe(100);
    expect(contractFirstInvoiceTotal([fee(100)], startsAt, saved)).toBe(200);
    // On the 1st, it runs from the start to its first billing date, then one month.
    const nov15 = new Date('2026-11-15T00:00:00Z');
    expect(
      contractFirstInvoiceTotal([{ ...fee(3000), periods: 1 }], nov15, new Date('2027-01-05'), 1)
    ).toBe(4600);
    expect(feeEndedBefore(startsAt, { periods: 1 }, saved)?.toISOString()).toBe(
      '2027-02-28T00:00:00.000Z'
    );
    expect(feeEndedBefore(startsAt, { periods: 2 }, saved)).toBeUndefined();
    expect(feeEndedBefore(startsAt, {}, saved)).toBeUndefined();
  });

  it('charges each fee in advance by its own first period, and leaves out fees in arrears', () => {
    const startsAt = new Date('2026-11-01T00:00:00Z');
    const fees = [
      { chargeType: 'OneTime' as const, amount: 100 },
      { ...fee(3000), billingTiming: 'InAdvance' as const },
      { ...fee(3650, 'annual'), billingTiming: 'InAdvance' as const },
      { ...fee(9999), billingTiming: 'InArrears' as const },
    ];
    expect(contractFirstInvoiceTotal(fees, startsAt, new Date('2026-11-01T12:00:00Z'))).toBe(
      100 + 3000 + 3650
    );
  });

  it('rounds to the cent once, at the end', () => {
    // 15 November to 1 January on the 1st: 16/30 of 100 and 100.
    const startsAt = new Date('2026-11-15T00:00:00Z');
    expect(firstPeriodCharge(100, startsAt, new Date('2027-01-01T00:00:00Z'), 1, 1)).toBe(153.33);
    // A day of its own works the same way: 15 to 20 November is 5 of the
    // 31 days from 20 October, then 20 November to 20 December is whole.
    expect(firstPeriodCharge(3000, startsAt, new Date('2026-12-20T00:00:00Z'), 1, 20)).toBe(
      3483.87
    );
  });

  it('ends the first period on the last day of a shorter month', () => {
    expect(firstPeriodEnd(new Date('2027-01-31T00:00:00Z')).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z'
    );
    expect(firstPeriodEnd(new Date('2026-11-03T00:00:00Z')).toISOString()).toBe(
      '2026-12-03T00:00:00.000Z'
    );
  });

  it("ends a quarterly or annual fee's first period on the same day", () => {
    expect(firstPeriodEnd(new Date('2026-11-30T00:00:00Z'), 3).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z'
    );
    expect(firstPeriodEnd(new Date('2026-04-18T00:00:00Z'), 12).toISOString()).toBe(
      '2027-04-18T00:00:00.000Z'
    );
  });
});

describe('getContractFirstInvoice', () => {
  const invoice = (name: string, created: string, total: string) =>
    ({ metadata: { name, creationTimestamp: created }, status: { total } }) as never;

  it('finds the first invoice with something to pay since the start', () => {
    const first = getContractFirstInvoice(
      [
        invoice('old-card-invoice', '2026-11-01T00:05:00Z', '120.00'),
        invoice('usage-tail', '2026-11-03T15:40:00Z', '0.00'),
        invoice('second-month', '2026-12-03T00:10:00Z', '2000.00'),
        invoice('first', '2026-11-03T14:43:42Z', '21959.55'),
      ],
      new Date('2026-11-03T00:00:00Z')
    );
    expect(first?.metadata?.name).toBe('first');
  });

  it('is undefined until it arrives', () => {
    expect(getContractFirstInvoice([], new Date('2026-11-03T00:00:00Z'))).toBeUndefined();
  });
});

describe('amounts', () => {
  it('parses what staff type', () => {
    expect(parseAmount('1,500.00')).toBe(1500);
    expect(parseAmount('$1000')).toBe(1000);
    expect(parseAmount('12.345')).toBeNaN();
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('-5')).toBeNaN();
  });

  it('formats pricing amounts and totals the invoices', () => {
    expect(toPricingAmount(1500)).toBe('1500.00');
    const fees = [
      { chargeType: 'OneTime' as const, amount: 1500 },
      { chargeType: 'Recurring' as const, amount: 1000 },
      { chargeType: 'Recurring' as const, amount: 500.5 },
      { chargeType: 'Recurring' as const, amount: Number.NaN },
    ];
    expect(firstInvoiceTotal(fees)).toBe(3000.5);
    expect(monthlyTotal(fees)).toBe(1500.5);
  });

  it('charges each fee its amount times its quantity', () => {
    const fees = [
      { chargeType: 'OneTime' as const, amount: 1500, quantity: 2 },
      { chargeType: 'Recurring' as const, amount: 300, quantity: 4 },
    ];
    expect(firstInvoiceTotal(fees)).toBe(4200);
    expect(monthlyTotal(fees)).toBe(1200);
  });

  it('totals recurring fees by interval and invoices only those in advance first', () => {
    const fees = [
      { chargeType: 'OneTime' as const, amount: 500 },
      { chargeType: 'Recurring' as const, amount: 1000, billingTiming: 'InArrears' as const },
      { chargeType: 'Recurring' as const, amount: 200 },
      {
        chargeType: 'Recurring' as const,
        amount: 900,
        interval: 'quarterly' as const,
        billingTiming: 'InAdvance' as const,
      },
      {
        chargeType: 'Recurring' as const,
        amount: 6000,
        interval: 'annual' as const,
        billingTiming: 'InArrears' as const,
      },
    ];
    expect(recurringTotals(fees)).toEqual({ monthly: 1200, quarterly: 900, annual: 6000 });
    // The one-time fee, the monthly fee without a timing (in advance) and
    // the quarterly one: fees in arrears come at the end of their period.
    expect(firstInvoiceTotal(fees)).toBe(1600);
    expect(hasFeesInArrears(fees)).toBe(true);
    expect(hasFeesInArrears(fees.slice(2, 4))).toBe(false);
  });
});

describe('draft contracts', () => {
  const draft = (
    startsAt?: string,
    chargeTypes: Array<'OneTime' | 'Recurring' | 'Usage'> = ['OneTime', 'Recurring']
  ): ComMiloapisBillingV1Alpha1Offer => ({
    metadata: {
      name: 'contract-acme-ops-20261101000000',
      labels: { [CONTRACT_BILLING_ACCOUNT_LABEL]: 'acme-ops' },
      ...(startsAt ? { annotations: { [CONTRACT_STARTS_AT_ANNOTATION]: startsAt } } : {}),
    },
    spec: {
      launchStage: 'Draft',
      chargeTypes,
      servicePricingRefs: [
        { name: 'setup', namespace: 'milo-system' },
        { name: 'ports', namespace: 'milo-system', quantity: 4, discount: { percentage: 10 } },
        { name: 'gone', namespace: 'milo-system' },
      ],
    },
  });

  it('knows a draft from a published contract or a catalog offer', () => {
    expect(isContractDraft(draft())).toBe(true);
    const published = draft();
    published.spec!.launchStage = 'GA';
    expect(isContractDraft(published)).toBe(false);
    expect(isContractDraft({ ...draft(), metadata: { name: 'payg' } })).toBe(false);
  });

  it('reads a draft the way it will bill, from its pricings', () => {
    const pricing = (name: string, chargeType: 'OneTime' | 'Recurring', amount: string) => ({
      metadata: { name },
      spec: { chargeType, amount, currency: 'USD', displayName: name },
    });
    const view = withDraftSnapshot(draft(), [
      pricing('setup', 'OneTime', '500.00'),
      pricing('ports', 'Recurring', '300.00'),
    ] as never);

    // A pricing deleted meanwhile is left out rather than shown blank.
    expect(view.spec?.servicePricings?.map((snapshot) => snapshot.name)).toEqual([
      'setup',
      'ports',
    ]);
    expect(getContractFees(view)).toEqual([
      expect.objectContaining({ name: 'setup', chargeType: 'OneTime', amount: 500, quantity: 1 }),
      expect.objectContaining({ name: 'ports', amount: 300, quantity: 4, discount: 10 }),
    ]);
  });

  it('publishes a new contract only with a start date billing accepts', () => {
    expect(draftPublishProblem(draft('2026-12-01T00:00:00Z'), null, now)).toBeNull();
    expect(draftPublishProblem(draft(), null, now)).toBe('no-start');
    // Up to 31 days back is fine: it's charged from its start.
    expect(draftPublishProblem(draft('2026-11-01T00:00:00Z'), null, now)).toBeNull();
    expect(draftPublishProblem(draft('2026-10-01T00:00:00Z'), null, now)).toBe('start-passed');
    expect(draftPublishProblem(draft('2028-01-01T00:00:00Z'), null, now)).toBe('start-too-far');
    // An entitlement without a contract gets one the same way.
    expect(draftPublishProblem(draft('2026-12-01T00:00:00Z'), entitlement(undefined), now)).toBe(
      null
    );
  });

  it('publishes a fee change onto the contract the account is on', () => {
    const upcoming = entitlement('2026-12-01T00:00:00Z');
    expect(draftPublishProblem(draft(), upcoming, now)).toBeNull();
    // A draft that set up a contract can't once the account is on one.
    expect(draftPublishProblem(draft('2026-12-01T00:00:00Z'), upcoming, now)).toBe(
      'contract-exists'
    );
    // Once started, one-time fees would be charged again.
    const started = entitlement('2026-10-01T00:00:00Z');
    expect(draftPublishProblem(draft(), started, now)).toBe('one-time-after-start');
    expect(draftPublishProblem(draft(undefined, ['Recurring']), started, now)).toBeNull();
  });
});

describe('fee renewals', () => {
  it('end the fee that many intervals from the start', () => {
    const start = new Date('2026-11-12T00:00:00Z');
    expect(feeEndsAt(start, 'monthly', 3).toISOString()).toBe('2027-02-12T00:00:00.000Z');
    expect(feeEndsAt(start, 'quarterly', 4).toISOString()).toBe('2027-11-12T00:00:00.000Z');
    expect(feeEndsAt(start, 'annual', 3).toISOString()).toBe('2029-11-12T00:00:00.000Z');
    expect(feeEndsAt(new Date('2027-01-31T00:00:00Z'), 'monthly', 1).toISOString()).toBe(
      '2027-02-28T00:00:00.000Z'
    );
  });

  it('are read from the snapshot, and typed ones parsed', () => {
    const promo = fixed('promo', 'Recurring', '100.00');
    promo.periods = 3;
    expect(getContractFees(offer([promo]))[0].periods).toBe(3);
    expect(parsePeriods('36')).toBe(36);
    expect(parsePeriods('')).toBeUndefined();
    expect(parsePeriods('0')).toBeUndefined();
  });
});

describe('fee supply dates and descriptions', () => {
  const days = { start: '2027-03-03', end: '2027-03-05' };

  it("read a one-time fee's supply date from the snapshot, never a recurring fee's", () => {
    const install = fixed('install', 'OneTime', '500.00', 'Cage install');
    install.servicePeriod = days;
    install.spec.description = 'Building and wiring the cage. ';
    const rack = fixed('rack', 'Recurring', '1000.00');
    rack.servicePeriod = days;
    const [setup, monthly] = getContractFees(offer([install, rack]));
    expect(setup).toMatchObject({
      servicePeriod: days,
      description: 'Building and wiring the cage.',
    });
    expect(monthly.servicePeriod).toBeUndefined();
    expect(monthly.description).toBeUndefined();
  });

  it("are read from a draft's references", () => {
    const view = withDraftSnapshot(
      {
        metadata: { name: 'contract-acme-ops-20261101000000' },
        spec: {
          launchStage: 'Draft',
          chargeTypes: ['OneTime'],
          servicePricingRefs: [{ name: 'install', namespace: 'milo-system', servicePeriod: days }],
        },
      },
      [
        {
          metadata: { name: 'install' },
          spec: {
            chargeType: 'OneTime',
            amount: '500.00',
            currency: 'USD',
            description: 'Building and wiring the cage.',
          },
        },
      ]
    );
    expect(view.spec?.servicePricings?.[0].servicePeriod).toEqual(days);
    expect(getContractFees(view)[0]).toMatchObject({
      servicePeriod: days,
      description: 'Building and wiring the cage.',
    });
  });
});

describe('billing on the invoice day', () => {
  const startsAt = new Date('2026-11-15T00:00:00Z');
  const day = (date: Date) => date.toISOString().slice(0, 10);

  it('finds the next billing date for each interval', () => {
    expect(day(nextBillingDate(startsAt, 1, 1))).toBe('2026-12-01');
    expect(day(nextBillingDate(startsAt, 1, 3))).toBe('2027-01-01');
    expect(day(nextBillingDate(startsAt, 1, 12))).toBe('2027-01-01');
    expect(day(nextBillingDate(new Date('2026-11-01T00:00:00Z'), 1, 1))).toBe('2026-11-01');
    expect(day(nextBillingDate(new Date('2026-11-03T00:00:00Z'), 10, 1))).toBe('2026-11-10');
  });

  it('counts renewals from the first billing date, after the prorated period', () => {
    expect(day(feeEndsAt(startsAt, 'monthly', 12))).toBe('2027-11-15');
    expect(day(feeEndsAt(startsAt, 'monthly', 12, 1))).toBe('2027-12-01');
  });

  it('prorates the first invoice to the next billing date', () => {
    const fees = [
      { chargeType: 'OneTime' as const, amount: 2500, quantity: 1 },
      { chargeType: 'Recurring' as const, amount: 300, quantity: 1, interval: 'monthly' as const },
    ];
    // 16 of November's 30 days of the monthly fee, and all of the one-time one.
    expect(contractFirstInvoiceTotal(fees, startsAt, startsAt, 1)).toBe(2660);
    expect(contractFirstInvoiceTotal(fees, startsAt, startsAt)).toBe(2800);
  });

  it('counts renewals from the first billing date on a day of its own', () => {
    expect(day(feeEndsAt(startsAt, 'monthly', 12, 20))).toBe('2027-11-20');
    expect(day(nextBillingDate(startsAt, 20, 3))).toBe('2027-01-20');
  });
});

describe('draft billing days', () => {
  const withAnnotations = (annotations: Record<string, string>) =>
    ({ metadata: { name: 'draft', annotations } }) as ComMiloapisBillingV1Alpha1Offer;

  it("reads a draft's day of its own, and falls back to the start day without a valid one", () => {
    expect(
      getDraftBillingDay(
        withAnnotations({
          [CONTRACT_BILLING_DAY_ANNOTATION]: 'DayOfMonth',
          [CONTRACT_BILLING_DAY_OF_MONTH_ANNOTATION]: '12',
        })
      )
    ).toEqual({ billingDay: 'DayOfMonth', billingDayOfMonth: 12 });
    expect(
      getDraftBillingDay(withAnnotations({ [CONTRACT_BILLING_DAY_ANNOTATION]: 'DayOfMonth' }))
    ).toEqual({ billingDay: 'StartDate' });
    expect(
      getDraftBillingDay(withAnnotations({ [CONTRACT_BILLING_DAY_ANNOTATION]: 'InvoiceDay' }))
    ).toEqual({ billingDay: 'InvoiceDay' });
    expect(getDraftBillingDay(null)).toEqual({ billingDay: 'StartDate' });
  });
});
