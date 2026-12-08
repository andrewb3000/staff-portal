import {
  billingActivityFilter,
  summarizeAccountAttention,
  summarizeAccountStanding,
  summarizeApplication,
  summarizeArrangement,
  summarizeBalance,
  summarizeBillingActivity,
  summarizeCharge,
  summarizeCharges,
  summarizeContract,
  summarizeContractDraft,
  summarizeContractTerm,
  summarizeCreditGrants,
  summarizeEntitlement,
  summarizeFleetAttention,
  summarizeFleetContracts,
  summarizeInvoice,
  summarizeOffer,
  summarizeOrganizationOverview,
  summarizeUsage,
} from './billing-summaries';
import type { Charge, ChargeDraft } from '@/features/billing/lib/charges';
import type { OrgUsageDashboardData } from '@/modules/billing/usage.types';
import type { ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity } from '@openapi/activity.miloapis.com/v1alpha1';
import type {
  ComMiloapisBillingV1Alpha1BillingAccount,
  ComMiloapisBillingV1Alpha1BillingArrangement,
  ComMiloapisBillingV1Alpha1BillingArrangementApplication,
  ComMiloapisBillingV1Alpha1BillingEntitlement,
  ComMiloapisBillingV1Alpha1CreditGrant,
  ComMiloapisBillingV1Alpha1Invoice,
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1PaymentMethod,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

type BillingAccount = ComMiloapisBillingV1Alpha1BillingAccount;
type BillingEntitlement = ComMiloapisBillingV1Alpha1BillingEntitlement;
type Invoice = ComMiloapisBillingV1Alpha1Invoice;
type Offer = ComMiloapisBillingV1Alpha1Offer;

const now = new Date('2026-11-20T12:00:00Z');

describe('summarizeAccountStanding', () => {
  it('reports payment, invoicing and terms', () => {
    const account = {
      status: {
        conditions: [
          { type: 'PaymentReady', status: 'True', reason: 'InvoiceTerms', message: 'Terms' },
          { type: 'InvoicingReady', status: 'False', reason: 'PastDue', message: 'Overdue' },
        ],
        paymentArrangement: {
          name: 'acme-terms',
          type: 'Invoice',
          invoice: { netDays: 45, creditLimit: '5000' },
        },
      },
    } as unknown as ComMiloapisBillingV1Alpha1BillingAccount;
    expect(summarizeAccountStanding(account)).toEqual({
      payment: { status: 'True', reason: 'InvoiceTerms', message: 'Terms' },
      invoicing: { status: 'False', reason: 'PastDue', message: 'Overdue' },
      paymentTerms: {
        type: 'Invoice',
        netDays: 45,
        creditLimit: '5000',
        startsAt: null,
        endsAt: null,
        endsWithContract: false,
      },
    });
  });

  it('is empty for an account billing has not reconciled', () => {
    expect(summarizeAccountStanding({} as ComMiloapisBillingV1Alpha1BillingAccount)).toEqual({
      payment: null,
      invoicing: null,
      paymentTerms: null,
    });
  });
});

describe('summarizeInvoice', () => {
  it('says how overdue a past-due invoice is and what is owed', () => {
    const invoice = {
      metadata: { name: 'acme-2026-10-abc' },
      spec: {
        billingAccountRef: { name: 'acme' },
        period: { start: '2026-10-01T00:00:00Z', end: '2026-10-31T23:59:59Z' },
      },
      status: {
        phase: 'PastDue',
        currencyCode: 'USD',
        total: '1200.00',
        amountDue: '1200.00',
        dueDate: '2026-11-10T00:00:00Z',
      },
    } as unknown as ComMiloapisBillingV1Alpha1Invoice;
    const summary = summarizeInvoice(invoice, now);
    expect(summary).toMatchObject({
      name: 'acme-2026-10-abc',
      billingAccountName: 'acme',
      phase: 'PastDue',
      amountDue: 1200,
      dueDate: '2026-11-10T00:00:00Z',
    });
    expect(summary.daysOverdue).toBe(10);
  });
});

describe('summarizeInvoice numbers and credits', () => {
  const invoice = (extra: { annotations?: Record<string, string>; number?: string }) =>
    ({
      metadata: { name: 'acme-2026-10-abc', annotations: extra.annotations },
      spec: { billingAccountRef: { name: 'acme' } },
      status: { phase: 'Paid', total: '80.00', creditsApplied: '20.00', number: extra.number },
    }) as unknown as Invoice;

  it('gives the number printed on the invoice, as the invoices card does', () => {
    const summary = summarizeInvoice(
      invoice({ annotations: { 'openmeter.miloapis.com/stripeInvoiceNumber': '1042-0003' } }),
      now
    );
    expect(summary.number).toBe('1042-0003');
    expect(summary.name).toBe('acme-2026-10-abc');
    expect(summary.creditsApplied).toBe('20.00');
  });

  it("falls back to the invoice's own number, and has none before it is issued", () => {
    expect(summarizeInvoice(invoice({ number: '1042-0004' }), now).number).toBe('1042-0004');
    expect(summarizeInvoice(invoice({}), now).number).toBeNull();
  });
});

describe('summarizeArrangement', () => {
  it('keeps the terms and whether they are in effect', () => {
    const arrangement = {
      metadata: { name: 'acme-terms' },
      spec: {
        billingAccountRef: { name: 'acme' },
        type: 'Invoice',
        startsAt: '2026-11-01T00:00:00Z',
        reason: 'Signed MSA',
        invoice: { netDays: 30, creditLimit: '5000', purchaseOrderNumber: 'PO-1' },
      },
    } as unknown as ComMiloapisBillingV1Alpha1BillingArrangement;
    expect(summarizeArrangement(arrangement, now)).toMatchObject({
      phase: 'Active',
      netDays: 30,
      creditLimit: '5000',
      purchaseOrderNumber: 'PO-1',
      reason: 'Signed MSA',
    });
  });
});

describe('summarizeApplication', () => {
  it('is pending until decided, with a link to review it', () => {
    const application = {
      metadata: { name: 'app-1', creationTimestamp: '2026-11-03T12:15:00Z' },
      spec: {
        billingAccountRef: { name: 'acme' },
        paymentOption: 'Invoice',
        organization: { legalName: 'Acme Holdings Ltd', type: 'Company' },
        invoice: { estimatedMonthlySpend: 'From1000To5000' },
      },
    } as unknown as ComMiloapisBillingV1Alpha1BillingArrangementApplication;
    const summary = summarizeApplication(application, 'org-acme');
    expect(summary).toMatchObject({
      phase: 'Pending',
      legalName: 'Acme Holdings Ltd',
      estimatedMonthlySpend: 'From1000To5000',
      orgName: 'org-acme',
    });
    expect(summary.url).toContain('app-1');
  });
});

describe('summarizeEntitlement', () => {
  const contractEntitlement = (contract: Record<string, unknown>, changeScheduled = true) =>
    ({
      metadata: { annotations: { 'openmeter.miloapis.com/offerChangeAt': '2026-12-03T00:00:00Z' } },
      spec: {
        billingAccountRef: { name: 'acme' },
        offerRef: { name: 'contract-acme-1' },
        contract,
      },
      status: {
        conditions: changeScheduled
          ? [
              {
                type: 'OpenMeterSubscriptionSynced',
                status: 'True',
                reason: 'OfferChangeScheduled',
              },
            ]
          : [],
      },
    }) as unknown as ComMiloapisBillingV1Alpha1BillingEntitlement;

  it('reports a contract with its billing day and any waiting change', () => {
    const entitlement = contractEntitlement({ startsAt: '2026-11-03T00:00:00Z' });
    expect(summarizeEntitlement(entitlement, null, undefined, now)).toMatchObject({
      offerName: 'contract-acme-1',
      contract: {
        startsAt: '2026-11-03T00:00:00Z',
        started: true,
        billingDay: 3,
        billingDayBasis: 'StartDate',
        offerChangeAt: '2026-12-03T00:00:00Z',
        term: null,
        renewalDue: null,
      },
    });
  });

  it('reports a fee change only while one is scheduled, as the contract card does', () => {
    const entitlement = contractEntitlement({ startsAt: '2026-11-03T00:00:00Z' }, false);
    expect(
      summarizeEntitlement(entitlement, null, undefined, now)?.contract?.offerChangeAt
    ).toBeNull();
  });

  it("bills a contract on the account's invoice day when it says so", () => {
    const entitlement = contractEntitlement({
      startsAt: '2026-11-18T00:00:00Z',
      billingDay: 'InvoiceDay',
    });
    // The standard terms invoice on the 1st.
    expect(summarizeEntitlement(entitlement, null, undefined, now)?.contract).toMatchObject({
      billingDay: 1,
      billingDayBasis: 'InvoiceDay',
    });
    const account = {
      spec: { paymentTerms: { invoiceDayOfMonth: 15 } },
    } as unknown as ComMiloapisBillingV1Alpha1BillingAccount;
    expect(summarizeEntitlement(entitlement, null, account, now)?.contract).toMatchObject({
      billingDay: 15,
      billingDayBasis: 'InvoiceDay',
    });
  });

  it("ignores the account's invoice day for a contract billed on its start day", () => {
    const entitlement = contractEntitlement({
      startsAt: '2026-11-18T00:00:00Z',
      billingDay: 'StartDate',
    });
    const account = {
      spec: { paymentTerms: { invoiceDayOfMonth: 15 } },
    } as unknown as ComMiloapisBillingV1Alpha1BillingAccount;
    expect(summarizeEntitlement(entitlement, null, account, now)?.contract).toMatchObject({
      billingDay: 18,
      billingDayBasis: 'StartDate',
    });
  });

  it('has no contract for a pay-as-you-go account, and nothing without an entitlement', () => {
    const entitlement = {
      spec: { billingAccountRef: { name: 'acme' }, offerRef: { name: 'payg' } },
    } as ComMiloapisBillingV1Alpha1BillingEntitlement;
    expect(summarizeEntitlement(entitlement, null, undefined, now)?.contract).toBeNull();
    expect(summarizeEntitlement(undefined, null, undefined, now)).toBeNull();
  });
});

describe('summarizeOffer', () => {
  const offer = {
    metadata: { name: 'payg', annotations: { 'kubernetes.io/display-name': 'PAYG' } },
    spec: {
      launchStage: 'GA',
      chargeTypes: ['Usage', 'Recurring'],
      servicePricings: [
        {
          name: 'platform-fee',
          spec: {
            chargeType: 'Recurring',
            currency: 'USD',
            serviceRef: 'compute.datumapis.com',
            displayName: 'Platform fee',
            amount: '10',
            interval: 'monthly',
          },
        },
      ],
    },
  } as unknown as ComMiloapisBillingV1Alpha1Offer;

  it('marks the default and lists prices only when asked', () => {
    const brief = summarizeOffer(offer, 'payg');
    expect(brief).toMatchObject({
      name: 'payg',
      displayName: 'PAYG',
      isDefault: true,
      priceCount: 1,
    });
    expect('prices' in brief).toBe(false);

    const full = summarizeOffer(offer, 'other', { withPrices: true });
    expect(full).toMatchObject({
      isDefault: false,
      prices: [{ name: 'Platform fee', chargeType: 'Recurring', amount: '10' }],
    });
  });
});

describe('summarizeUsage', () => {
  it('lists metered usage, biggest spend first, without empty meters', () => {
    const dashboard = {
      selectedProject: 'all',
      selectedBillingCycle: 'current',
      billingCycles: [{ value: 'current', label: 'Nov 1 – Nov 30' }],
      usage: {
        status: 'ok',
        days: 30,
        spend: { amount: 12.5, currency: 'USD' },
        meters: [
          {
            meterDefinition: 'a',
            label: 'vCPU',
            values: [],
            total: 100,
            spend: { amount: 2.5, currency: 'USD' },
          },
          {
            meterDefinition: 'b',
            label: 'Egress',
            values: [],
            total: 50,
            spend: { amount: 10, currency: 'USD' },
          },
          { meterDefinition: 'c', label: 'Idle', values: [], total: 0 },
        ],
      },
    } as unknown as OrgUsageDashboardData;
    const summary = summarizeUsage(dashboard);
    expect(summary.cycleLabel).toBe('Nov 1 – Nov 30');
    expect(summary.meters.map((m) => m.label)).toEqual(['Egress', 'vCPU']);
    expect(summary.spend).toEqual({ amount: 12.5, currency: 'USD' });
  });

  it('keeps what usage costs before discounts, and the discount', () => {
    const spend = { amount: 0, beforeDiscounts: 412.3, discount: 412.3, currency: 'USD' };
    const dashboard = {
      selectedProject: 'all',
      selectedBillingCycle: 'current',
      billingCycles: [],
      usage: {
        status: 'ok',
        days: 30,
        spend,
        meters: [{ meterDefinition: 'a', label: 'vCPU', values: [], total: 100, spend }],
      },
    } as unknown as OrgUsageDashboardData;
    const summary = summarizeUsage(dashboard);
    expect(summary.spend).toEqual(spend);
    // Fully discounted usage is still usage.
    expect(summary.meters).toEqual([
      { label: 'vCPU', service: null, total: 100, unit: null, spend },
    ]);
  });
});

// ─── Contracts ───────────────────────────────────────────────────────────────

const contractOffer = (overrides: Partial<NonNullable<Offer['spec']>> = {}): Offer =>
  ({
    metadata: { name: 'contract-acme-1', creationTimestamp: '2026-10-20T00:00:00Z' },
    spec: {
      launchStage: 'GA',
      chargeTypes: ['OneTime', 'Recurring', 'Usage'],
      servicePricings: [
        {
          name: 'fee-setup',
          servicePeriod: { start: '2026-11-10', end: '2026-11-10' },
          spec: {
            chargeType: 'OneTime',
            currency: 'USD',
            displayName: 'Setup fee',
            amount: '1500.00',
            sku: 'DC-SETUP',
          },
        },
        {
          name: 'fee-ports',
          quantity: 4,
          discount: { percentage: 25 },
          billingTiming: 'InArrears',
          periods: 12,
          spec: {
            chargeType: 'Recurring',
            currency: 'USD',
            displayName: 'Cross connect',
            amount: '300.00',
            pricingUnit: 'port',
            interval: 'monthly',
          },
        },
        {
          name: 'fee-support',
          billingTiming: 'InAdvance',
          spec: {
            chargeType: 'Recurring',
            currency: 'USD',
            displayName: 'Support',
            amount: '6000.00',
            interval: 'annual',
          },
        },
      ],
      ...overrides,
    },
  }) as unknown as Offer;

const contractAccount = (
  status: Record<string, unknown> = {},
  spec: Record<string, unknown> = {}
): BillingAccount =>
  ({
    metadata: { name: 'acme', namespace: 'organization-org-acme' },
    spec: { currencyCode: 'USD', paymentTerms: { netDays: 30 }, ...spec },
    status: { phase: 'Ready', ...status },
  }) as unknown as BillingAccount;

const contractEntitlement = (contract: Record<string, unknown>): BillingEntitlement =>
  ({
    metadata: { name: 'acme-contract' },
    spec: {
      billingAccountRef: { name: 'acme' },
      offerRef: { name: 'contract-acme-1' },
      contract,
    },
  }) as unknown as BillingEntitlement;

describe('summarizeContractTerm', () => {
  it('reports where the term stands from the account, and the offer after from the entitlement', () => {
    const account = contractAccount({
      contract: {
        startsAt: '2026-04-18T00:00:00Z',
        billingDayOfMonth: 18,
        term: {
          months: 36,
          atEnd: 'Stop',
          phase: 'InTerm',
          currentTermStartsAt: '2026-04-18T00:00:00Z',
          endsAt: '2029-04-18T00:00:00Z',
          renewalDueAt: '2029-01-18T00:00:00Z',
          stopsAt: '2029-04-18T00:00:00Z',
        },
      },
    });
    const entitlement = contractEntitlement({
      startsAt: '2026-04-18T00:00:00Z',
      term: { months: 36, atEnd: 'Stop', offerAfterRef: { name: 'payg-v6' } },
    });
    expect(summarizeContractTerm(account, entitlement)).toEqual({
      months: 36,
      atEnd: 'Stop',
      renewMonths: null,
      phase: 'InTerm',
      currentTermStartsAt: '2026-04-18T00:00:00Z',
      endsAt: '2029-04-18T00:00:00Z',
      renewals: 0,
      renewalDueAt: '2029-01-18T00:00:00Z',
      stopsAt: '2029-04-18T00:00:00Z',
      offerAfter: 'payg-v6',
      offerAfterUrl: '/admin/offers/payg-v6',
    });
  });

  it('renews for the first term again unless the contract says otherwise', () => {
    const term = { months: 12, atEnd: 'Renew', phase: 'InTerm', renewals: 2 };
    const account = (extra: Record<string, unknown>) =>
      contractAccount({
        contract: { startsAt: '2024-04-18T00:00:00Z', term: { ...term, ...extra } },
      });
    expect(summarizeContractTerm(account({}), undefined)).toMatchObject({
      renewMonths: 12,
      renewals: 2,
    });
    expect(summarizeContractTerm(account({ renewMonths: 6 }), undefined)?.renewMonths).toBe(6);
  });

  it('reads what was agreed from the entitlement before billing has worked the term out', () => {
    const entitlement = contractEntitlement({
      startsAt: '2026-12-01T00:00:00Z',
      term: { months: 24 },
    });
    expect(summarizeContractTerm(contractAccount(), entitlement)).toMatchObject({
      months: 24,
      atEnd: 'MonthToMonth',
      phase: null,
      endsAt: null,
    });
  });

  it('is null for a contract without a term', () => {
    const entitlement = contractEntitlement({ startsAt: '2026-11-03T00:00:00Z' });
    expect(summarizeContractTerm(contractAccount(), entitlement)).toBeNull();
  });
});

describe('summarizeContract', () => {
  const entitlement = contractEntitlement({ startsAt: '2026-11-03T00:00:00Z' });

  it('is null without a contract', () => {
    const payg = {
      spec: { billingAccountRef: { name: 'acme' }, offerRef: { name: 'payg' } },
    } as BillingEntitlement;
    const account = contractAccount();
    expect(summarizeContract({ account, entitlement: payg, offer: null, now })).toBeNull();
    expect(summarizeContract({ account, entitlement: undefined, offer: null, now })).toBeNull();
  });

  it('lists the fees as the contract card does', () => {
    const contract = summarizeContract({
      account: contractAccount(),
      entitlement,
      offer: contractOffer(),
      now,
    });
    expect(contract).toMatchObject({
      startsAt: '2026-11-03T00:00:00Z',
      started: true,
      billingDay: 3,
      billingDayBasis: 'StartDate',
      term: null,
      renewalDue: null,
      currency: 'USD',
      usageBilled: true,
      offerDiscountPercent: null,
      // 4 × $300 less 25% a month; $6,000 a year.
      recurring: { monthly: 900, quarterly: 0, annual: 6000 },
      moreFees: 0,
    });
    expect(contract?.fees).toEqual([
      {
        name: 'Setup fee',
        chargeType: 'OneTime',
        alreadyCharged: true,
        total: 1500,
        unitAmount: 1500,
        quantity: 1,
        supplyDate: { start: '2026-11-10', end: '2026-11-10' },
        sku: 'DC-SETUP',
      },
      {
        name: 'Cross connect',
        chargeType: 'Recurring',
        total: 900,
        unitAmount: 300,
        quantity: 4,
        pricingUnit: 'port',
        discountPercent: 25,
        totalBeforeDiscount: 1200,
        interval: 'monthly',
        billingTiming: 'InArrears',
        periods: 12,
        endsAt: '2027-11-03',
      },
      {
        name: 'Support',
        chargeType: 'Recurring',
        total: 6000,
        unitAmount: 6000,
        quantity: 1,
        interval: 'annual',
        billingTiming: 'InAdvance',
        periods: null,
        endsAt: null,
      },
    ]);
  });

  it('lists the next invoice and the ones that differ from the monthly run', () => {
    const contract = summarizeContract({
      account: contractAccount(),
      entitlement,
      offer: contractOffer(),
      now,
    });
    // Next: Dec 3, the first month of the fee billed in arrears, due in 30 days.
    expect(contract?.upcomingInvoices?.[0]).toEqual({
      date: '2026-12-03',
      dueDate: '2027-01-02',
      total: 900,
      plusUsage: true,
      charges: [
        { name: 'Cross connect', total: 900, periodStart: '2026-11-03', periodEnd: '2026-12-03' },
      ],
      moreCharges: 0,
    });
    // Then the annual fee's renewal, a year after the start.
    expect(contract?.upcomingInvoices?.[1]).toMatchObject({
      date: '2027-11-03',
      total: 6900,
      charges: [{ name: 'Cross connect' }, { name: 'Support' }],
    });
    expect(contract?.upcomingInvoices).toHaveLength(2);
    // Twelve invoices in the contract's first 12 months, ten of them the monthly run.
    expect(contract?.otherUpcomingInvoices).toBe(10);
    expect(contract?.scheduleThrough).toBe('2027-11-03');
    expect(contract).not.toHaveProperty('scheduleNote');
  });

  it('still lists invoices for a contract past its first year', () => {
    // Fifteen months in: the fee with twelve periods has ended.
    const later = new Date('2028-02-01T00:00:00Z');
    const contract = summarizeContract({
      account: contractAccount(),
      entitlement,
      offer: contractOffer(),
      now: later,
    });
    // Next: Feb 3, with only usage on it.
    expect(contract?.upcomingInvoices?.[0]).toEqual({
      date: '2028-02-03',
      dueDate: '2028-03-04',
      total: 0,
      plusUsage: true,
      charges: [],
      moreCharges: 0,
    });
    // Then the annual fee's next renewal.
    expect(contract?.upcomingInvoices?.[1]).toMatchObject({
      date: '2028-11-03',
      total: 6000,
      charges: [{ name: 'Support', periodStart: '2028-11-03', periodEnd: '2029-11-03' }],
    });
    expect(contract?.upcomingInvoices).toHaveLength(2);
    // A year of invoices from now, however old the contract is.
    expect(contract?.otherUpcomingInvoices).toBe(11);
    expect(contract?.scheduleThrough).toBe('2029-02-03');
  });

  it('leaves a fee whose last period is over out of the recurring totals', () => {
    const running = summarizeContract({
      account: contractAccount(),
      entitlement,
      offer: contractOffer(),
      now: new Date('2027-11-02T00:00:00Z'),
    });
    expect(running).toMatchObject({ recurring: { monthly: 900, quarterly: 0, annual: 6000 } });
    expect(running?.fees?.[1]).not.toHaveProperty('ended');

    // Its twelve periods end on Nov 3, 2027.
    const over = summarizeContract({
      account: contractAccount(),
      entitlement,
      offer: contractOffer(),
      now: new Date('2027-11-03T00:00:00Z'),
    });
    expect(over).toMatchObject({ recurring: { monthly: 0, quarterly: 0, annual: 6000 } });
    // Still listed, so staff can see what the contract used to charge.
    expect(over?.fees?.[1]).toMatchObject({
      name: 'Cross connect',
      ended: true,
      endsAt: '2027-11-03',
    });
    expect(over?.fees?.[2]).not.toHaveProperty('ended');
  });

  it("bills on the account's invoice day when the contract says so", () => {
    const contract = summarizeContract({
      account: contractAccount({}, { paymentTerms: { netDays: 30, invoiceDayOfMonth: 15 } }),
      entitlement: contractEntitlement({
        startsAt: '2026-11-03T00:00:00Z',
        billingDay: 'InvoiceDay',
      }),
      offer: contractOffer(),
      now,
    });
    expect(contract).toMatchObject({ billingDay: 15, billingDayBasis: 'InvoiceDay' });
    // The twelve periods are counted from the first billing date, Nov 15.
    expect(contract?.fees?.[1]).toMatchObject({ endsAt: '2027-11-15' });
    expect(contract?.upcomingInvoices?.[0]?.date).toBe('2026-12-15');
  });

  describe('a contract set to stop', () => {
    const stopping = (stopsAt: string, phase = 'InTerm') =>
      contractAccount({
        conditions: [
          { type: 'ContractRenewalDue', status: 'True', reason: 'TermEndingSoon', message: 'Soon' },
        ],
        contract: {
          startsAt: '2026-11-03T00:00:00Z',
          billingDayOfMonth: 3,
          term: {
            months: 3,
            atEnd: 'Stop',
            phase,
            currentTermStartsAt: '2026-11-03T00:00:00Z',
            endsAt: stopsAt,
            stopsAt,
          },
        },
      });
    const summarize = (account: BillingAccount, at = now) =>
      summarizeContract({ account, entitlement, offer: contractOffer(), now: at });

    it('lists no invoice after the stop, and says so, even when the next one comes before it', () => {
      // Stops on Feb 3: after the next invoice (Dec 3), before the annual fee's renewal.
      const contract = summarize(stopping('2027-02-03T00:00:00Z'));
      expect(contract?.renewalDue).toEqual({
        status: 'True',
        reason: 'TermEndingSoon',
        message: 'Soon',
      });
      // Only the next invoice is listed, and it is before the stop.
      expect(contract?.upcomingInvoices?.map((invoice) => invoice.date)).toEqual(['2026-12-03']);
      // Jan 3 and Feb 3 are the rest: nothing after the stop is counted.
      expect(contract?.otherUpcomingInvoices).toBe(2);
      expect(contract?.scheduleThrough).toBe('2027-02-03');
      expect(contract?.scheduleNote).toBe(
        'The contract stops on 2027-02-03: no invoices are listed after that date, and the one on it may differ.'
      );
    });

    it('has no note for a stop beyond the schedule', () => {
      const contract = summarize(stopping('2029-11-03T00:00:00Z'));
      expect(contract).not.toHaveProperty('scheduleNote');
      expect(contract?.scheduleThrough).toBe('2027-11-03');
      expect(contract?.otherUpcomingInvoices).toBe(10);
    });

    it('lists nothing once it has stopped', () => {
      const contract = summarize(
        stopping('2027-02-03T00:00:00Z', 'Stopped'),
        new Date('2027-03-01T00:00:00Z')
      );
      expect(contract).toMatchObject({
        upcomingInvoices: [],
        otherUpcomingInvoices: 0,
        scheduleThrough: '2027-02-03',
        scheduleNote: 'The contract stopped on 2027-02-03, so it sends no more invoices.',
      });
    });
  });

  it("leaves the fees and schedule out when the offer couldn't be read", () => {
    const account = contractAccount({
      contract: { startsAt: '2026-11-03T00:00:00Z', billingDayOfMonth: 3, usageBilled: false },
    });
    expect(summarizeContract({ account, entitlement, offer: null, now })).toMatchObject({
      fees: null,
      usageBilled: false,
      // Unknown, not none.
      upcomingInvoices: null,
      otherUpcomingInvoices: null,
      scheduleThrough: null,
    });
  });
});

describe('summarizeContractDraft', () => {
  const draft = (annotations: Record<string, string> = {}) =>
    ({
      ...contractOffer({ launchStage: 'Draft' }),
      metadata: {
        name: 'contract-acme-draft',
        creationTimestamp: '2026-11-19T09:00:00Z',
        labels: { 'billing.miloapis.com/contract-billing-account': 'acme' },
        annotations,
      },
    }) as unknown as Offer;

  it('is a new contract for an account without one', () => {
    const summary = summarizeContractDraft({
      draft: draft({ 'billing.miloapis.com/contract-starts-at': '2026-12-01T00:00:00Z' }),
      hasPrices: true,
      account: contractAccount(),
      entitlement: undefined,
      now,
    });
    expect(summary).toMatchObject({
      name: 'contract-acme-draft',
      kind: 'NewContract',
      savedAt: '2026-11-19T09:00:00Z',
      startsAt: '2026-12-01T00:00:00.000Z',
      billingDay: 1,
      billingDayBasis: 'StartDate',
      publishProblem: null,
      recurring: { monthly: 900, annual: 6000 },
    });
    // Nothing is charged yet, and the fee's periods run from the draft's start.
    expect(summary.fees?.[0]).not.toHaveProperty('alreadyCharged');
    expect(summary.fees?.[1]).toMatchObject({ endsAt: '2027-12-01' });
  });

  it('says why a draft cannot be published as it is', () => {
    const summary = summarizeContractDraft({
      draft: draft(),
      hasPrices: true,
      account: contractAccount(),
      entitlement: undefined,
      now,
    });
    expect(summary).toMatchObject({ startsAt: null, billingDay: null, publishProblem: 'no-start' });
  });

  it("is a fee change on the contract's own dates once the account has one", () => {
    const summary = summarizeContractDraft({
      draft: draft(),
      hasPrices: false,
      account: contractAccount(),
      entitlement: contractEntitlement({ startsAt: '2026-11-03T00:00:00Z' }),
      now,
    });
    expect(summary).toMatchObject({
      kind: 'FeeChange',
      startsAt: null,
      billingDay: 3,
      // The contract has started, so its one-time fee would be charged again.
      publishProblem: 'one-time-after-start',
      fees: null,
    });
  });
});

// ─── Charges ─────────────────────────────────────────────────────────────────

const charge = (
  name: string,
  spec: Record<string, unknown>,
  status: Record<string, unknown> = {},
  metadata: Record<string, unknown> = {}
): Charge =>
  ({
    metadata: { name, creationTimestamp: '2026-11-18T10:00:00Z', ...metadata },
    spec: {
      billingAccountRef: { name: 'acme' },
      description: 'Cross connect install',
      quantity: '2',
      unitAmount: '250.00',
      currency: 'USD',
      invoice: 'NextInvoice',
      ...spec,
    },
    status,
  }) as unknown as Charge;

describe('summarizeCharge', () => {
  it('says when a held charge is invoiced and that it can still be removed', () => {
    const summary = summarizeCharge(
      charge(
        'install-x7k2p',
        { discountPercent: '10', note: 'Agreed with Sam on the call' },
        {
          phase: 'Scheduled',
          amount: '500.00',
          amountDue: '450.00',
          invoiceAt: '2026-12-01T00:00:00Z',
          removableUntil: '2026-11-30T23:00:00Z',
        },
        { annotations: { 'billing.miloapis.com/added-by': 'staff@datum.net' } }
      )
    );
    expect(summary).toEqual({
      name: 'install-x7k2p',
      description: 'Cross connect install',
      catalogItem: null,
      quantity: '2',
      unitAmount: '250.00',
      pricingUnit: null,
      discountPercent: '10',
      amount: '450.00',
      currency: 'USD',
      servicePeriod: null,
      state: 'NextInvoice',
      invoiceAt: '2026-12-01T00:00:00Z',
      daysUntilDue: null,
      removable: true,
      removableUntil: '2026-11-30T23:00:00Z',
      invoice: null,
      addedBy: 'staff@datum.net',
      addedAt: '2026-11-18T10:00:00Z',
      note: 'Agreed with Sam on the call',
    });
  });

  it('gives the unit, a price in fractions of a cent rounded to the cent, and its own due date', () => {
    const summary = summarizeCharge(
      charge('gpu-x7k2p', {
        quantity: '192',
        unitAmount: '26.480729',
        pricingUnit: 'hr',
        invoice: 'Now',
        daysUntilDue: 15,
      })
    );
    expect(summary).toMatchObject({
      quantity: '192',
      unitAmount: '26.480729',
      pricingUnit: 'hr',
      amount: '5084.30',
      daysUntilDue: 15,
    });
  });

  it('cannot be removed once it is on its invoice', () => {
    const summary = summarizeCharge(
      charge(
        'c',
        {},
        {
          phase: 'Scheduled',
          invoiceAt: '2026-12-01T00:00:00Z',
          conditions: [{ type: 'OnInvoice', status: 'True', reason: 'Added' }],
        }
      )
    );
    expect(summary).toMatchObject({ state: 'NextInvoice', removable: false, removableUntil: null });
  });

  it("names an invoiced charge's invoice by the number printed on it", () => {
    const invoices = [
      {
        metadata: {
          name: 'acme-2026-11-abc',
          annotations: { 'openmeter.miloapis.com/stripeInvoiceNumber': '1042-0007' },
        },
        status: { documentUri: 'https://invoice.example/1042-0007' },
      },
    ] as unknown as Invoice[];
    const summary = summarizeCharge(
      charge(
        'c',
        { invoice: 'Now' },
        { phase: 'Invoiced', invoiceRef: { name: 'acme-2026-11-abc' } }
      ),
      invoices
    );
    expect(summary).toMatchObject({
      state: 'Invoiced',
      removable: false,
      invoice: {
        name: 'acme-2026-11-abc',
        number: '1042-0007',
        documentUrl: 'https://invoice.example/1042-0007',
      },
    });
  });

  it('works the amount out until billing has, and says what a charge waits for or why it failed', () => {
    const waiting = summarizeCharge(
      charge(
        'c',
        { discountPercent: '10' },
        {
          conditions: [
            {
              type: 'Ready',
              status: 'False',
              reason: 'WaitingForInvoiceGroup',
              message: '1 of 3 added',
            },
          ],
        }
      )
    );
    expect(waiting).toMatchObject({
      state: 'Waiting',
      amount: '450.00',
      removable: true,
      waitingFor: 'WaitingForInvoiceGroup',
      waitingMessage: '1 of 3 added',
    });

    const failed = summarizeCharge(
      charge(
        'c',
        {},
        {
          phase: 'Failed',
          conditions: [
            { type: 'Ready', status: 'False', reason: 'Refused', message: 'No tax code' },
          ],
        }
      )
    );
    expect(failed).toMatchObject({ state: 'Failed', failure: 'No tax code' });
  });
});

describe('summarizeCharges', () => {
  const draft = {
    metadata: {
      name: 'draft-1',
      creationTimestamp: '2026-11-19T10:00:00Z',
      annotations: {
        'staff-portal.datum.net/charge-send': JSON.stringify({ names: ['sent-1', 'sent-2'] }),
      },
    },
    spec: {
      billingAccountRef: { name: 'acme' },
      invoice: 'Now',
      lines: [
        { description: 'Remote hands', quantity: '3', unitAmount: '100.00', note: 'Ticket 4411' },
        { description: 'Cabling', quantity: '1', unitAmount: '50.00', discountPercent: '50' },
      ],
    },
  } as unknown as ChargeDraft;

  it('lists charges newest first, with the drafts not sent yet', () => {
    const summary = summarizeCharges({
      charges: [
        charge('old', {}, {}, { creationTimestamp: '2026-11-01T00:00:00Z' }),
        charge('sent-1', {}, {}, { creationTimestamp: '2026-11-19T10:05:00Z' }),
      ],
      drafts: [draft],
      invoices: [],
    });
    expect(summary.chargeCount).toBe(2);
    expect(summary.charges.map((c) => c.name)).toEqual(['sent-1', 'old']);
    expect(summary.drafts).toEqual([
      {
        name: 'draft-1',
        savedAt: '2026-11-19T10:00:00Z',
        invoiceTiming: 'Now',
        daysUntilDue: null,
        lineCount: 2,
        // $300 and half of $50.
        total: '325.00',
        currency: 'USD',
        // A send stopped after the first line's charge was added.
        linesAlreadyAdded: 1,
        lines: [
          {
            description: 'Remote hands',
            quantity: '3',
            unitAmount: '100.00',
            pricingUnit: null,
            discountPercent: null,
            servicePeriod: null,
            note: 'Ticket 4411',
          },
          {
            description: 'Cabling',
            quantity: '1',
            unitAmount: '50.00',
            pricingUnit: null,
            discountPercent: '50',
            servicePeriod: null,
            note: null,
          },
        ],
        moreLines: 0,
      },
    ]);
  });

  it('counts the charges past its cap', () => {
    const many = Array.from({ length: 34 }, (_, i) => charge(`c-${i}`, {}));
    const summary = summarizeCharges({ charges: many, drafts: [], invoices: [] });
    expect(summary.charges).toHaveLength(30);
    expect(summary.moreCharges).toBe(4);
  });
});

// ─── Credits ─────────────────────────────────────────────────────────────────

describe('credits', () => {
  const balance = {
    status: {
      retrievedAt: '2026-11-20T09:00:00Z',
      currency: 'USD',
      balance: { creditRemaining: '130.00', amountOwed: '75.00' },
      forecast: {
        periodStart: '2026-11-01T00:00:00Z',
        periodEnd: '2026-12-01T00:00:00Z',
        estimatedSpend: '60.00',
        estimatedCreditUsed: '60.00',
        estimatedAmountDue: '0.00',
        estimatedCreditRemaining: '70.00',
      },
      grants: [{ name: 'signup-credit', amount: '100.00', used: '20.00', remaining: '80.00' }],
    },
  };
  const grant = (name: string, extra: Record<string, unknown> = {}) =>
    ({
      metadata: { name, creationTimestamp: '2026-10-01T00:00:00Z', ...extra },
      spec: {
        billingAccountRef: { name: 'acme' },
        amount: '100.00',
        currency: 'USD',
        reason: 'Promotional',
        description: 'Welcome credit',
        voided: false,
      },
      status: { phase: 'Active', expiresAt: '2027-01-01T00:00:00Z' },
    }) as unknown as ComMiloapisBillingV1Alpha1CreditGrant;

  it('reports the posted balance and the forecast of the current period', () => {
    expect(summarizeBalance(balance)).toEqual({
      retrievedAt: '2026-11-20T09:00:00Z',
      currency: 'USD',
      creditRemaining: '130.00',
      amountOwed: '75.00',
      forecast: {
        periodStart: '2026-11-01T00:00:00Z',
        periodEnd: '2026-12-01T00:00:00Z',
        estimatedSpend: '60.00',
        estimatedCreditUsed: '60.00',
        estimatedAmountDue: '0.00',
        estimatedCreditRemaining: '70.00',
      },
    });
    expect(summarizeBalance({})).toMatchObject({ creditRemaining: null, forecast: null });
  });

  it("lists grants newest first, with what's left of each when the balance is served", () => {
    const grants = [
      grant('signup-credit', {
        labels: { 'services.miloapis.com/credit-grant-default': 'true' },
      }),
      grant('goodwill', { creationTimestamp: '2026-11-05T00:00:00Z' }),
    ];
    const summary = summarizeCreditGrants(grants, balance);
    expect(summary).toMatchObject({ grantCount: 2, activeGrantCount: 2, moreGrants: 0 });
    expect(summary.grants.map((g) => g.name)).toEqual(['goodwill', 'signup-credit']);
    expect(summary.grants[1]).toEqual({
      name: 'signup-credit',
      amount: '100.00',
      currency: 'USD',
      reason: 'Promotional',
      description: 'Welcome credit',
      phase: 'Active',
      voided: false,
      signupCredit: true,
      grantedAt: '2026-10-01T00:00:00Z',
      effectiveAt: null,
      expiresAt: '2027-01-01T00:00:00Z',
      used: '20.00',
      remaining: '80.00',
    });
    // Without the balance, what's left isn't known.
    expect(summarizeCreditGrants(grants, null).grants[1]).toMatchObject({
      used: null,
      remaining: null,
    });
  });
});

// ─── Activity ────────────────────────────────────────────────────────────────

describe('billing activity', () => {
  it("filters as the account's Activity page does", () => {
    expect(billingActivityFilter('org-acme')).toBe(
      'spec.resource.apiGroup == "billing.miloapis.com" && spec.resource.namespace == "organization-org-acme"'
    );
    expect(billingActivityFilter('a"b')).toContain('"organization-a\\"b"');
  });

  it('keeps the sentence, who and what, and clips long changes', () => {
    const activity = {
      metadata: { name: 'a1', creationTimestamp: '2026-11-19T14:02:00Z' },
      spec: {
        summary: 'Invoice 1042-0003 for acme is past due',
        changeSource: 'system',
        actor: { type: 'controller', name: 'stripe-provider' },
        resource: { apiGroup: 'billing.miloapis.com', kind: 'Invoice', name: 'acme-2026-10-abc' },
        changes: Array.from({ length: 6 }, (_, i) => ({
          field: `spec.f${i}`,
          old: 'x'.repeat(300),
          new: 'y',
        })),
      },
    } as unknown as ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity;
    const summary = summarizeBillingActivity(activity);
    expect(summary).toMatchObject({
      time: '2026-11-19T14:02:00Z',
      summary: 'Invoice 1042-0003 for acme is past due',
      actor: 'stripe-provider',
      source: 'system',
      kind: 'Invoice',
      name: 'acme-2026-10-abc',
      moreChanges: 2,
    });
    expect(summary.changes).toHaveLength(4);
    expect(summary.changes?.[0].old).toHaveLength(121);
    expect(summary.changes?.[0].new).toBe('y');
  });

  it("prefers a person's name, and leaves changes out when there are none", () => {
    const activity = {
      spec: {
        summary: 'Sam granted payment terms to acme',
        changeSource: 'human',
        actor: { type: 'user', name: 'u-1', email: 'sam@datum.net', displayName: 'Sam Lee' },
        resource: { kind: 'BillingArrangement', name: 'acme-terms' },
      },
    } as unknown as ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity;
    const summary = summarizeBillingActivity(activity);
    expect(summary.actor).toBe('Sam Lee');
    expect(summary).not.toHaveProperty('changes');
  });
});

// ─── Attention ───────────────────────────────────────────────────────────────

const cardAccount = (
  name: string,
  status: Record<string, unknown> = {},
  spec: Record<string, unknown> = {}
): BillingAccount =>
  ({
    metadata: { name, namespace: `organization-org-${name}` },
    spec: {
      currencyCode: 'USD',
      defaultPaymentMethodRef: { name: 'primary' },
      contactInfo: { email: 'a@example.com', name: 'A' },
      ...spec,
    },
    status: {
      phase: 'Ready',
      linkedProjectsCount: 1,
      conditions: [{ type: 'PaymentReady', status: 'True', reason: 'PaymentMethodReady' }],
      ...status,
    },
  }) as unknown as BillingAccount;

const cardFor = (accountName: string, status: Record<string, unknown> = {}) =>
  ({
    metadata: { name: 'primary', namespace: `organization-org-${accountName}` },
    spec: { billingAccountRef: { name: accountName } },
    status: {
      phase: 'Active',
      details: {
        type: 'card',
        card: { brand: 'visa', last4: '4242', expiryMonth: 2, expiryYear: 2029 },
      },
      ...status,
    },
  }) as unknown as ComMiloapisBillingV1Alpha1PaymentMethod;

const invoiceFor = (accountName: string, name: string, status: Record<string, unknown>) =>
  ({
    metadata: { name, namespace: `organization-org-${accountName}` },
    spec: {
      billingAccountRef: { name: accountName },
      period: { start: '2026-10-01T00:00:00Z', end: '2026-10-31T00:00:00Z' },
    },
    status,
  }) as unknown as Invoice;

const pastDue = (accountName: string, name: string, amount: string, dueDate: string) =>
  invoiceFor(accountName, name, {
    phase: 'PastDue',
    currencyCode: 'USD',
    total: amount,
    amountDue: amount,
    dueDate,
  });

const entitlementFor = (accountName: string) =>
  ({
    metadata: { namespace: `organization-org-${accountName}` },
    spec: { billingAccountRef: { name: accountName }, offerRef: { name: 'payg' } },
  }) as unknown as BillingEntitlement;

describe('summarizeAccountAttention', () => {
  it('rolls every past-due invoice into one issue, and names the checks it could not run', () => {
    const attention = summarizeAccountAttention({
      account: cardAccount('acme', {
        paymentArrangement: { name: 't', type: 'Invoice', invoice: { creditLimit: '5000' } },
      }),
      invoices: [
        pastDue('acme', 'i1', '100.00', '2026-11-10T00:00:00Z'),
        pastDue('acme', 'i2', '250.00', '2026-10-21T00:00:00Z'),
      ],
      paymentMethods: [cardFor('acme')],
      entitlement: entitlementFor('acme'),
      now,
    });
    expect(attention.issues).toEqual([
      {
        key: 'invoicePastDue',
        severity: 'error',
        invoiceCount: 2,
        amount: 350,
        currency: 'USD',
        maxDaysOverdue: 30,
      },
    ]);
    // Both read usage, which the tools don't load.
    expect(attention.notChecked).toEqual(['creditLimit', 'usageSpike']);
  });

  it('leaves a check out, rather than passing it, when its list could not be read', () => {
    const attention = summarizeAccountAttention({ account: cardAccount('acme'), now });
    expect(attention.issues).toEqual([]);
    expect(attention.notChecked).toEqual(
      expect.arrayContaining(['invoicePastDue', 'paymentMethod', 'cardExpiry', 'offer'])
    );
  });

  it("adds billing's renewal flag and payment terms about to end", () => {
    const attention = summarizeAccountAttention({
      account: cardAccount('acme', {
        conditions: [
          { type: 'PaymentReady', status: 'True', reason: 'InvoiceTerms' },
          {
            type: 'ContractRenewalDue',
            status: 'True',
            reason: 'MonthToMonth',
            message: 'Month to month since 18 April 2026',
          },
        ],
        paymentArrangement: { name: 't', type: 'Invoice', endsAt: '2026-12-05T00:00:00Z' },
        contract: {
          startsAt: '2025-04-18T00:00:00Z',
          term: { months: 12, atEnd: 'MonthToMonth', endsAt: '2026-04-18T00:00:00Z' },
        },
      }),
      invoices: [],
      paymentMethods: [],
      entitlement: entitlementFor('acme'),
      now,
    });
    expect(attention.issues).toEqual([
      {
        key: 'contractRenewalDue',
        severity: 'warning',
        reason: 'MonthToMonth',
        message: 'Month to month since 18 April 2026',
        termEndsAt: '2026-04-18T00:00:00Z',
        stopsAt: null,
      },
      { key: 'paymentTermsEnding', severity: 'info', endsAt: '2026-12-05T00:00:00Z' },
    ]);
  });

  it('ignores a renewal flag that is off and terms ending later or already over', () => {
    const account = (endsAt: string) =>
      cardAccount('acme', {
        conditions: [
          { type: 'PaymentReady', status: 'True', reason: 'InvoiceTerms' },
          { type: 'ContractRenewalDue', status: 'False', reason: 'InTerm' },
        ],
        paymentArrangement: { name: 't', type: 'Invoice', endsAt },
      });
    const issuesFor = (endsAt: string) =>
      summarizeAccountAttention({
        account: account(endsAt),
        invoices: [],
        paymentMethods: [],
        entitlement: entitlementFor('acme'),
        now,
      }).issues;
    expect(issuesFor('2027-03-01T00:00:00Z')).toEqual([]);
    expect(issuesFor('2026-11-01T00:00:00Z')).toEqual([]);
  });

  it('flags a missing card on any account, unless card checks need projects', () => {
    const inputs = {
      account: cardAccount('idle', { linkedProjectsCount: 0 }),
      invoices: [],
      paymentMethods: [],
      entitlement: entitlementFor('idle'),
      now,
    };
    expect(summarizeAccountAttention(inputs).issues).toEqual([
      { key: 'paymentMethod', severity: 'error', reason: 'missing' },
    ]);
    expect(summarizeAccountAttention(inputs, { cardChecksNeedProjects: true }).issues).toEqual([]);
  });
});

describe('summarizeFleetAttention', () => {
  const fleet = (minSeverity?: 'error' | 'warning' | 'info') =>
    summarizeFleetAttention({
      accounts: [
        cardAccount('healthy'),
        cardAccount('small-debt'),
        cardAccount('big-debt'),
        // No card, but nothing to bill.
        cardAccount('idle', { linkedProjectsCount: 0 }),
        cardAccount('no-card'),
        cardAccount('archived', { phase: 'Archived' }),
        // A business with no tax ID: worth knowing, not worth a list.
        cardAccount('no-tax-id', {}, { contactInfo: { email: 'a@b.c', businessName: 'Acme' } }),
        cardAccount('no-offer'),
      ],
      invoices: [
        pastDue('small-debt', 'i1', '40.00', '2026-11-10T00:00:00Z'),
        pastDue('big-debt', 'i2', '900.00', '2026-11-10T00:00:00Z'),
        pastDue('archived', 'i3', '10.00', '2026-11-10T00:00:00Z'),
        // A leftover from the provider before OpenMeter, which nothing updates.
        {
          ...pastDue('healthy', 'i4', '5000.00', '2026-01-10T00:00:00Z'),
          metadata: {
            name: 'i4',
            namespace: 'organization-org-healthy',
            annotations: { 'amberflo.billing.miloapis.com/invoiceKey': 'k' },
          },
        } as Invoice,
      ],
      paymentMethods: [
        'healthy',
        'small-debt',
        'big-debt',
        'archived',
        'no-tax-id',
        'no-offer',
      ].map((name) => cardFor(name)),
      entitlements: [
        'healthy',
        'small-debt',
        'big-debt',
        'idle',
        'no-card',
        'archived',
        'no-tax-id',
      ].map(entitlementFor),
      invoicesComplete: true,
      now,
      minSeverity,
    });

  it('lists the accounts with something wrong, worst and most owed first', () => {
    const summary = fleet();
    expect(summary).toMatchObject({
      checkedAccounts: 7,
      flaggedAccounts: 4,
      minSeverity: 'warning',
      byIssue: { invoicePastDue: 2, paymentMethod: 1, offer: 1, taxId: 1 },
      moreAccounts: 0,
      // Usage isn't loaded, so its check ran for no account.
      notChecked: { usageSpike: 7 },
      invoicesComplete: true,
    });
    expect(summary.accounts.map((a) => a.billingAccountName)).toEqual([
      'big-debt',
      'small-debt',
      'no-card',
      'no-offer',
    ]);
    expect(summary.accounts[0]).toEqual({
      orgName: 'org-big-debt',
      billingAccountName: 'big-debt',
      displayName: 'A',
      phase: 'Ready',
      linkedProjects: 1,
      issues: [
        {
          key: 'invoicePastDue',
          severity: 'error',
          invoiceCount: 1,
          amount: 900,
          currency: 'USD',
          maxDaysOverdue: 10,
        },
      ],
      notChecked: ['usageSpike'],
      url: '/customers/billing-accounts/org-big-debt/big-debt',
    });
  });

  it('narrows to errors, or widens to things worth knowing', () => {
    expect(fleet('error').accounts.map((a) => a.billingAccountName)).toEqual([
      'big-debt',
      'small-debt',
      'no-card',
    ]);
    expect(fleet('info').accounts.map((a) => a.billingAccountName)).toContain('no-tax-id');
  });

  it("skips the offer check when entitlements couldn't be read, and says the invoices were partial", () => {
    const summary = summarizeFleetAttention({
      accounts: [cardAccount('no-offer')],
      invoices: [],
      paymentMethods: [cardFor('no-offer')],
      entitlements: undefined,
      invoicesComplete: false,
      now,
    });
    expect(summary.flaggedAccounts).toBe(0);
    expect(summary.notChecked).toMatchObject({ offer: 1 });
    expect(summary.invoicesComplete).toBe(false);
  });

  describe('when a list stopped before its end', () => {
    // Each owes money, so each is listed whatever its card or offer says.
    const debt = (name: string) => pastDue(name, `${name}-i1`, '100.00', '2026-11-10T00:00:00Z');
    const partial = (overrides: Partial<Parameters<typeof summarizeFleetAttention>[0]> = {}) =>
      summarizeFleetAttention({
        // "later-page" has a card and an offer, but neither record was read.
        accounts: [cardAccount('seen'), cardAccount('later-page')],
        invoices: [debt('seen'), debt('later-page')],
        paymentMethods: [cardFor('seen')],
        entitlements: [entitlementFor('seen')],
        invoicesComplete: true,
        now,
        ...overrides,
      });
    const row = (summary: ReturnType<typeof partial>, name: string) =>
      summary.accounts.find((account) => account.billingAccountName === name);
    const keys = (summary: ReturnType<typeof partial>, name: string) =>
      row(summary, name)?.issues.map((issue) => issue.key);

    it('reports a missing card and a missing offer from lists read to their end', () => {
      const summary = partial();
      expect(keys(summary, 'later-page')).toEqual(['invoicePastDue', 'paymentMethod', 'offer']);
      expect(row(summary, 'later-page')?.notChecked).toEqual(['usageSpike']);
      expect(summary.byIssue).toMatchObject({ paymentMethod: 1, offer: 1 });
    });

    it("doesn't call a card missing when the payment method list was cut short", () => {
      const summary = partial({ paymentMethodsComplete: false });
      // No card was read for it, which isn't the same as it having none.
      expect(keys(summary, 'later-page')).toEqual(['invoicePastDue', 'offer']);
      expect(row(summary, 'later-page')?.notChecked).toEqual([
        'paymentMethod',
        'cardExpiry',
        'usageSpike',
      ]);
      expect(summary.byIssue).not.toHaveProperty('paymentMethod');
      expect(summary.notChecked).toMatchObject({ paymentMethod: 1, cardExpiry: 1 });
      // The account whose default card was read is still checked.
      expect(row(summary, 'seen')?.notChecked).toEqual(['usageSpike']);
    });

    it("doesn't call an offer missing when the entitlement list was cut short", () => {
      const summary = partial({ entitlementsComplete: false });
      expect(keys(summary, 'later-page')).toEqual(['invoicePastDue', 'paymentMethod']);
      expect(row(summary, 'later-page')?.notChecked).toEqual(['usageSpike', 'offer']);
      expect(summary.byIssue).not.toHaveProperty('offer');
      expect(summary.notChecked).toMatchObject({ offer: 1 });
      expect(row(summary, 'seen')?.notChecked).toEqual(['usageSpike']);
    });

    it("leaves an account off the list when all that's wrong with it can't be confirmed", () => {
      const summary = partial({
        invoices: [],
        paymentMethodsComplete: false,
        entitlementsComplete: false,
      });
      expect(summary.flaggedAccounts).toBe(0);
      expect(summary.notChecked).toEqual({
        usageSpike: 2,
        paymentMethod: 1,
        cardExpiry: 1,
        offer: 1,
      });
    });

    it('still reports a default card that was read and has failed', () => {
      const summary = partial({
        paymentMethods: [cardFor('seen', { phase: 'Failed', failureMessage: 'Card declined' })],
        paymentMethodsComplete: false,
      });
      expect(keys(summary, 'seen')).toEqual(['invoicePastDue', 'paymentMethod']);
      expect(row(summary, 'seen')?.issues[1]).toMatchObject({ reason: 'failed' });
    });

    it("doesn't trust a card that isn't the account's default, from a list cut short", () => {
      // The only card read is a spare that failed; the default wasn't read.
      const spare = {
        ...cardFor('seen', { phase: 'Failed' }),
        metadata: { name: 'spare', namespace: 'organization-org-seen' },
      } as ComMiloapisBillingV1Alpha1PaymentMethod;
      const cutShort = partial({ paymentMethods: [spare], paymentMethodsComplete: false });
      expect(keys(cutShort, 'seen')).toEqual(['invoicePastDue']);
      expect(row(cutShort, 'seen')?.notChecked).toEqual(
        expect.arrayContaining(['paymentMethod', 'cardExpiry'])
      );
      // Read to its end, the same list says it's the account's only card.
      const whole = partial({ paymentMethods: [spare] });
      expect(keys(whole, 'seen')).toEqual(['invoicePastDue', 'paymentMethod']);
    });

    it("doesn't count card checks as unrun for an account that funds no project", () => {
      const summary = partial({
        accounts: [cardAccount('later-page', { linkedProjectsCount: 0 })],
        paymentMethodsComplete: false,
      });
      expect(row(summary, 'later-page')?.notChecked).toEqual(['usageSpike']);
    });
  });
});

describe('unusual invoices from part of the invoice list', () => {
  const invoices = [
    ...['a', 'b', 'c'].map((name) =>
      invoiceFor('acme', name, { phase: 'Paid', total: '10.00', amountPaid: '10.00' })
    ),
    invoiceFor('acme', 'huge', { phase: 'Paid', total: '5000.00', amountPaid: '5000.00' }),
  ];
  const attention = (invoicesComplete: boolean) =>
    summarizeAccountAttention({
      account: cardAccount('acme'),
      invoices,
      paymentMethods: [cardFor('acme')],
      entitlement: entitlementFor('acme'),
      invoicesComplete,
      now,
    });

  it('flags one against the rest when every invoice was read', () => {
    expect(attention(true).issues.map((issue) => issue.key)).toEqual(['invoiceUnusual']);
  });

  it("doesn't compare against a baseline it only read part of", () => {
    const partial = attention(false);
    expect(partial.issues).toEqual([]);
    expect(partial.notChecked).toContain('invoiceUnusual');
    expect(partial.incomplete).not.toContain('invoiceUnusual');
  });
});

// ─── Fleet contracts ─────────────────────────────────────────────────────────

describe('summarizeFleetContracts', () => {
  const withContract = (
    name: string,
    contract: Record<string, unknown>,
    status: Record<string, unknown> = {}
  ) =>
    cardAccount(name, {
      contract: { startsAt: '2026-01-15T00:00:00Z', billingDayOfMonth: 15, ...contract },
      ...status,
    });
  const term = (extra: Record<string, unknown>) => ({
    months: 12,
    atEnd: 'MonthToMonth',
    phase: 'InTerm',
    currentTermStartsAt: '2026-01-15T00:00:00Z',
    endsAt: '2027-01-15T00:00:00Z',
    ...extra,
  });
  const renewalDue = (reason: string) => ({
    conditions: [{ type: 'ContractRenewalDue', status: 'True', reason, message: reason }],
  });

  const accounts = [
    cardAccount('payg'),
    // Billing has flagged it: its term ends inside the notice.
    withContract('ending', { term: term({}) }, renewalDue('TermEndingSoon')),
    // The term is over and it carries on month to month.
    withContract(
      'rolling',
      { term: term({ phase: 'MonthToMonth', endsAt: '2026-07-15T00:00:00Z' }) },
      renewalDue('MonthToMonth')
    ),
    // Set to stop next month.
    withContract('stopping', {
      term: term({
        atEnd: 'Stop',
        endsAt: '2026-12-15T00:00:00Z',
        stopsAt: '2026-12-15T00:00:00Z',
      }),
    }),
    // Years to run.
    withContract('long', { term: term({ months: 36, endsAt: '2029-01-15T00:00:00Z' }) }),
    // No term, but its fee has a last period.
    withContract(
      'fee-ending',
      {
        usageBilled: true,
        fees: [
          {
            name: 'fee-1',
            displayName: 'Cabinet',
            chargeType: 'Recurring',
            amount: '1000.00',
            quantity: 2,
            currency: 'USD',
            interval: 'monthly',
            periods: 12,
            endsAt: '2027-01-15T00:00:00Z',
          },
        ],
      },
      { discounts: [{ name: 'fee-1', percentage: 10 }] }
    ),
    withContract('stopped', {
      term: term({ atEnd: 'Stop', phase: 'Stopped', endsAt: '2026-10-15T00:00:00Z' }),
    }),
  ];

  it('lists the contracts needing a decision, soonest first', () => {
    const summary = summarizeFleetContracts(accounts, now);
    expect(summary).toMatchObject({
      contractCount: 6,
      dueCount: 4,
      withinDays: 90,
      withoutTerm: 1,
      moreContracts: 0,
    });
    expect(summary.contracts.map((c) => [c.billingAccountName, c.dueReasons, c.dueDate])).toEqual([
      // Already month to month: no date to wait for.
      ['rolling', ['MonthToMonth'], null],
      ['stopping', ['Stopping'], '2026-12-15T00:00:00Z'],
      ['ending', ['TermEndingSoon'], '2027-01-15T00:00:00Z'],
      ['fee-ending', ['FeeEnding'], '2027-01-15T00:00:00Z'],
    ]);
  });

  it('gives each contract its recurring fees after discounts, and where to find it', () => {
    const summary = summarizeFleetContracts(accounts, now);
    expect(summary.contracts[3]).toMatchObject({
      orgName: 'org-fee-ending',
      displayName: 'A',
      startsAt: '2026-01-15T00:00:00Z',
      started: true,
      billingDay: 15,
      term: null,
      renewalDue: null,
      // 2 × $1,000 less 10%.
      recurring: { monthly: 1800, quarterly: 0, annual: 0 },
      usageBilled: true,
      nextFeeEnd: { name: 'Cabinet', endsAt: '2027-01-15T00:00:00Z' },
      url: '/customers/billing-accounts/org-fee-ending/fee-ending',
    });
  });

  it('leaves a fee whose last period is over out of the recurring fees', () => {
    const account = withContract('dropped-a-fee', {
      fees: [
        {
          name: 'fee-kept',
          chargeType: 'Recurring',
          amount: '500.00',
          currency: 'USD',
          interval: 'monthly',
        },
        {
          name: 'fee-ended',
          chargeType: 'Recurring',
          amount: '1000.00',
          currency: 'USD',
          interval: 'monthly',
          periods: 6,
          endsAt: '2026-07-15T00:00:00Z',
        },
        {
          name: 'fee-ending',
          chargeType: 'Recurring',
          amount: '200.00',
          currency: 'USD',
          interval: 'monthly',
          periods: 12,
          endsAt: '2027-01-15T00:00:00Z',
        },
      ],
    });
    const [contract] = summarizeFleetContracts([account], now, { all: true }).contracts;
    // $500 and the $200 still running; the $1,000 fee ended in July.
    expect(contract.recurring).toEqual({ monthly: 700, quarterly: 0, annual: 0 });
    expect(contract.nextFeeEnd).toEqual({ name: 'fee-ending', endsAt: '2027-01-15T00:00:00Z' });
    // On the day a fee ends it stops counting.
    const [onTheDay] = summarizeFleetContracts([account], new Date('2027-01-15T00:00:00Z'), {
      all: true,
    }).contracts;
    expect(onTheDay.recurring.monthly).toBe(500);
  });

  it("doesn't give the offer after a stop, which it hasn't read, as none", () => {
    const summary = summarizeFleetContracts(accounts, now);
    const stopping = summary.contracts.find((c) => c.billingAccountName === 'stopping');
    expect(stopping?.term).toMatchObject({ atEnd: 'Stop', stopsAt: '2026-12-15T00:00:00Z' });
    expect(stopping?.term).not.toHaveProperty('offerAfter');
    expect(stopping?.term).not.toHaveProperty('offerAfterUrl');
  });

  it('looks as far ahead as asked', () => {
    // 30 days reaches the stop on Dec 15, not the term and fee ending in January.
    const near = summarizeFleetContracts(accounts, now, { withinDays: 30 });
    expect(near.contracts.map((c) => c.billingAccountName)).toEqual([
      'rolling',
      'stopping',
      // Billing's own flag stands whatever the window.
      'ending',
    ]);
    // Three years reaches the long contract's term too.
    const far = summarizeFleetContracts(accounts, now, { withinDays: 1095 });
    expect(far.contracts.find((c) => c.billingAccountName === 'long')?.dueReasons).toEqual([
      'TermEnding',
    ]);
  });

  it('lists every contract when asked, those needing a decision first', () => {
    const summary = summarizeFleetContracts(accounts, now, { all: true });
    expect(summary.contracts.map((c) => c.billingAccountName)).toEqual([
      'rolling',
      'stopping',
      'ending',
      'fee-ending',
      'long',
      'stopped',
    ]);
    expect(summary.contracts[5].dueReasons).toEqual([]);
  });
});

describe('summarizeOrganizationOverview', () => {
  const binding = (project: string, accountName: string) =>
    ({
      metadata: { name: `${project}-binding` },
      spec: { projectRef: { name: project }, billingAccountRef: { name: accountName } },
      status: { phase: 'Active' },
    }) as any;

  const projects = [
    { name: 'web', displayName: 'Website' },
    { name: 'api', displayName: 'API' },
    { name: 'lab', displayName: 'Lab' },
  ];

  const overview = (overrides: Partial<Parameters<typeof summarizeOrganizationOverview>[0]> = {}) =>
    summarizeOrganizationOverview({
      orgName: 'org-acme',
      accounts: [
        cardAccount('main'),
        cardAccount('debt'),
        cardAccount('old', { phase: 'Archived' }),
      ],
      bindings: [binding('web', 'main'), binding('api', 'debt')],
      paymentMethods: [cardFor('main'), cardFor('debt')],
      entitlements: [entitlementFor('main'), entitlementFor('debt')],
      offers: new Map([
        [
          'payg',
          {
            metadata: {
              name: 'payg',
              annotations: { 'kubernetes.io/display-name': 'Pay as you go' },
            },
          } as any,
        ],
      ]),
      invoices: [pastDue('debt', 'i1', '300.00', '2026-11-01T00:00:00Z')],
      projects,
      now,
      ...overrides,
    });

  it('summarizes each account that is not archived, with its offer and issues', () => {
    const summary = overview();

    expect(summary.billingAccounts.map((a) => a.name)).toEqual(['main', 'debt']);
    expect(summary.archivedAccountCount).toBe(1);
    const main = summary.billingAccounts[0];
    expect(main).toMatchObject({
      phase: 'Ready',
      linkedProjectCount: 1,
      offer: { offerName: 'payg', offerDisplayName: 'Pay as you go' },
      issues: [],
      url: '/customers/billing-accounts/org-acme/main',
    });
    expect(summary.billingAccounts[1].issues[0]).toMatchObject({
      key: 'invoicePastDue',
      invoiceCount: 1,
    });
  });

  it('maps each project to the account that funds it and flags the rest', () => {
    const summary = overview();

    expect(summary.projects).toEqual([
      expect.objectContaining({ name: 'web', billingAccountName: 'main' }),
      expect.objectContaining({ name: 'api', billingAccountName: 'debt' }),
      expect.objectContaining({ name: 'lab', billingAccountName: null }),
    ]);
    expect(summary.unboundProjectCount).toBe(1);
  });

  it('lists what needs doing, past due before the gaps it finds', () => {
    const summary = overview();

    expect(summary.needsAction.map((a) => a.key)).toEqual([
      'invoicePastDue',
      'projectsWithoutBillingAccount',
    ]);
    expect(summary.needsAction[0]).toMatchObject({
      billingAccountName: 'debt',
      billingAccountUrl: '/customers/billing-accounts/org-acme/debt',
    });
    expect(summary.needsAction[1]).toMatchObject({ projects: ['lab'] });
  });

  it('flags an organization with projects and no billing account', () => {
    const summary = overview({ accounts: [], bindings: [] });

    expect(summary.needsAction).toEqual([
      { key: 'noBillingAccount', severity: 'warning', projectCount: 3 },
    ]);
  });

  it('leaves checks that could not run unchecked rather than passing or failing them', () => {
    const summary = overview({
      bindings: undefined,
      paymentMethods: undefined,
      entitlements: undefined,
    });

    expect(summary.notChecked).toEqual(['projectBindings']);
    expect(summary.unboundProjectCount).toBe(0);
    expect(summary.needsAction.map((a) => a.key)).toEqual(['invoicePastDue']);
    expect(summary.billingAccounts[0].notChecked).toEqual(
      expect.arrayContaining(['paymentMethod', 'cardExpiry', 'offer'])
    );
  });

  it('only flags an organization with no billing account when every account was read', () => {
    const summary = overview({
      accounts: [cardAccount('old', { phase: 'Archived' })],
      bindings: [],
      accountsComplete: false,
    });

    // The bindings were read in full, so the projects are still unfunded.
    expect(summary.needsAction.map((a) => a.key)).toEqual(['projectsWithoutBillingAccount']);
    expect(summary.notChecked).toEqual(['billingAccounts']);
  });

  it('gives an unknown linked project count rather than zero when the bindings stopped early', () => {
    const counted = overview({
      accounts: [
        cardAccount('main', { linkedProjectsCount: 4 }),
        cardAccount('debt', { linkedProjectsCount: undefined }),
      ],
      bindings: [binding('web', 'main'), binding('api', 'debt')],
      bindingsComplete: false,
    });

    expect(counted.billingAccounts.map((a) => [a.name, a.linkedProjectCount])).toEqual([
      ['main', 4],
      ['debt', null],
    ]);
  });

  it('does not call a project unfunded when the bindings stopped before their end', () => {
    const summary = overview({ bindings: [binding('web', 'main')], bindingsComplete: false });

    expect(summary.projects).toEqual([
      expect.objectContaining({ name: 'web', billingAccountName: 'main' }),
      expect.objectContaining({ name: 'api', billingAccountName: undefined }),
      expect.objectContaining({ name: 'lab', billingAccountName: undefined }),
    ]);
    expect(summary.unboundProjectCount).toBe(0);
    expect(summary.needsAction.map((a) => a.key)).toEqual(['invoicePastDue']);
    expect(summary.notChecked).toEqual(['projectBindings']);
  });
});
