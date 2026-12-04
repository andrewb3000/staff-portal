import type { BillingAccount, Invoice } from '../utils';
import type { ContractFee } from './contract';
import {
  accountContractFees,
  buildContractView,
  contractFeesVersion,
  contractInvoicesSince,
  contractStopsAt,
  contractUsageRates,
  discountedRate,
  contractValueWindow,
  getContractTerm,
  invoiceForBillingDate,
  termProgress,
  type ContractFeeRow,
  type ContractFeesVersion,
  type ContractTerm,
  type ContractViewFee,
  type FeeBilling,
} from './contract-view';
import type {
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const fee = (changes: Partial<ContractFee> & Pick<ContractFee, 'name'>): ContractFee => ({
  label: changes.name,
  chargeType: 'Recurring',
  amount: 100,
  quantity: 1,
  interval: 'monthly',
  billingTiming: 'InAdvance',
  ...changes,
});

const oneTime = (name: string, amount: number): ContractFee =>
  fee({ name, amount, chargeType: 'OneTime', interval: undefined, billingTiming: undefined });

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const day = (date: Date | undefined) => date?.toISOString().slice(0, 10);

/** A charge as its date and the period it's for: "2026-12-01 for 2026-12-01..2027-01-01". */
const billing = (value: FeeBilling | undefined) =>
  value
    ? value.period
      ? `${day(value.date)} for ${day(value.period.from)}..${day(value.period.to)}`
      : day(value.date)
    : undefined;

const term = (changes: Partial<ContractTerm> = {}): ContractTerm => ({
  phase: 'InTerm',
  atEnd: 'Renew',
  months: 12,
  renewMonths: 12,
  renewals: 0,
  currentTermStartsAt: utc('2026-09-01'),
  endsAt: utc('2027-09-01'),
  ...changes,
});

const byName = (rows: ContractFeeRow[]) =>
  Object.fromEntries(rows.map((row) => [row.fee.name, row]));

describe('buildContractView', () => {
  // A 12-month contract from 1 September 2026, seen on 4 December: monthly
  // fees in advance and one in arrears, a quarterly and an annual fee, one
  // that ran for three months, and a one-time setup fee.
  const startsAt = utc('2026-09-01');
  const now = new Date('2026-12-04T10:00:00Z');
  const fees = [
    oneTime('install', 2500),
    fee({ name: 'cabinet', amount: 1200, quantity: 2 }),
    fee({ name: 'power', amount: 170, quantity: 10 }),
    fee({ name: 'cross-connect', amount: 300, quantity: 4 }),
    fee({ name: 'ipv4', amount: 48, discount: 10, billingTiming: 'InArrears' }),
    fee({ name: 'support', amount: 1500, interval: 'quarterly' }),
    fee({ name: 'platform', amount: 6000, interval: 'annual' }),
    fee({ name: 'migration', amount: 400, periods: 3 }),
  ];
  const view = buildContractView({
    startsAt,
    started: true,
    fees,
    billsUsage: true,
    netDays: 30,
    term: term(),
    now,
  });
  const rows = byName(view.rows);

  it('lists recurring fees first, then one-time fees, in the contract order', () => {
    expect(view.rows.map((row) => row.fee.name)).toEqual([
      'cabinet',
      'power',
      'cross-connect',
      'ipv4',
      'support',
      'platform',
      'migration',
      'install',
    ]);
  });

  it('bills a monthly fee in advance for the period starting on the invoice date', () => {
    expect(billing(rows.cabinet.lastBilled)).toBe('2026-12-01 for 2026-12-01..2027-01-01');
    expect(billing(rows.cabinet.nextBill)).toBe('2027-01-01 for 2027-01-01..2027-02-01');
    expect(rows.cabinet).toMatchObject({ status: 'active', amount: 2400, endsAt: undefined });
  });

  it('bills a monthly fee in arrears for the period ending on the invoice date', () => {
    expect(billing(rows.ipv4.lastBilled)).toBe('2026-12-01 for 2026-11-01..2026-12-01');
    expect(billing(rows.ipv4.nextBill)).toBe('2027-01-01 for 2026-12-01..2027-01-01');
    // After its 10% discount.
    expect(rows.ipv4.amount).toBe(43.2);
  });

  it('bills a quarterly fee every third month', () => {
    expect(billing(rows.support.lastBilled)).toBe('2026-12-01 for 2026-12-01..2027-03-01');
    expect(billing(rows.support.nextBill)).toBe('2027-03-01 for 2027-03-01..2027-06-01');
  });

  it('bills an annual fee on the anniversary', () => {
    expect(billing(rows.platform.lastBilled)).toBe('2026-09-01 for 2026-09-01..2027-09-01');
    expect(billing(rows.platform.nextBill)).toBe('2027-09-01 for 2027-09-01..2028-09-01');
  });

  it('ends a fee with periods after its last one, with nothing more to bill', () => {
    expect(billing(rows.migration.lastBilled)).toBe('2026-11-01 for 2026-11-01..2026-12-01');
    expect(rows.migration.nextBill).toBeUndefined();
    expect(day(rows.migration.endsAt)).toBe('2026-12-01');
    expect(rows.migration).toMatchObject({ status: 'ended', endReason: 'periods' });
  });

  it('keeps a fee with periods active through its last period', () => {
    const during = buildContractView({
      startsAt,
      started: true,
      fees,
      billsUsage: true,
      now: new Date('2026-11-15T00:00:00Z'),
    });
    expect(byName(during.rows).migration).toMatchObject({ status: 'active', nextBill: undefined });
  });

  it('marks a one-time fee billed once the contract has started', () => {
    expect(billing(rows.install.lastBilled)).toBe('2026-09-01');
    expect(rows.install.nextBill).toBeUndefined();
    expect(rows.install).toMatchObject({ status: 'billed', endsAt: undefined });
  });

  it('schedules every fee, the one-time fee included, before the contract starts', () => {
    const before = buildContractView({
      startsAt,
      started: false,
      fees,
      billsUsage: true,
      term: term(),
      now: new Date('2026-08-20T00:00:00Z'),
    });
    const scheduled = byName(before.rows);
    expect(before.rows.every((row) => row.status === 'scheduled')).toBe(true);
    expect(scheduled.install.lastBilled).toBeUndefined();
    expect(billing(scheduled.install.nextBill)).toBe('2026-09-01');
    expect(billing(scheduled.cabinet.nextBill)).toBe('2026-09-01 for 2026-09-01..2026-10-01');
    // In arrears, the first charge is a month in.
    expect(billing(scheduled.ipv4.nextBill)).toBe('2026-10-01 for 2026-09-01..2026-10-01');
    expect(before.invoicedSoFar).toBe(0);
    // Nothing has ended yet, so the fee that runs three months still counts.
    expect(before.recurring.monthly).toBe(5743.2);
  });

  it('totals the recurring fees still running, after discounts', () => {
    expect(view.recurring).toEqual({ monthly: 5343.2, quarterly: 1500, annual: 6000 });
    expect(view.oneTimeTotal).toBe(2500);
  });

  it("adds up the term's fixed fees and how much is invoiced so far", () => {
    expect(view.window).toMatchObject({ kind: 'term' });
    // 12 months of monthly fees, 4 quarters, 1 year, 3 months of migration and the setup fee.
    expect(view.termValue).toBe(79818.4);
    // Through 1 December: 4 months in advance, 3 in arrears, 2 quarters, the year, and the rest.
    expect(view.invoicedSoFar).toBe(34029.6);
    expect(rows.ipv4.termValue).toBe(518.4);
  });

  it('lists the invoices to come from the same schedule', () => {
    expect(day(view.upcoming[0].date)).toBe('2027-01-01');
    expect(view.upcoming[0]).toMatchObject({ total: 5343.2, billsUsage: true });
    expect(day(view.upcoming[0].dueDate)).toBe('2027-01-31');
    // A year ahead of now, however long the contract has run.
    expect(day(view.upcoming[view.upcoming.length - 1].date)).toBe('2027-12-01');
  });

  it('reaches a year ahead for a contract in a later year', () => {
    const later = buildContractView({
      startsAt: utc('2024-03-10'),
      started: true,
      fees: [fee({ name: 'platform', amount: 6000, interval: 'annual' })],
      billsUsage: false,
      now,
    });
    const [row] = later.rows;
    expect(billing(row.lastBilled)).toBe('2026-03-10 for 2026-03-10..2027-03-10');
    expect(billing(row.nextBill)).toBe('2027-03-10 for 2027-03-10..2028-03-10');
    // Without a term, the value is the contract year now falls in.
    expect(later.window.kind).toBe('year');
    expect([day(later.window.from), day(later.window.to)]).toEqual(['2026-03-10', '2027-03-10']);
    expect(later).toMatchObject({ termValue: 6000, invoicedSoFar: 6000 });
  });

  describe('billed on the account’s invoice day', () => {
    // Starting 15 September and billed on the 1st: the first period runs to
    // 1 October and is prorated, 16 of September's 30 days.
    const proratedView = buildContractView({
      startsAt: utc('2026-09-15'),
      started: true,
      fees: [fee({ name: 'ports', amount: 300 }), fee({ name: 'trial', amount: 90, periods: 3 })],
      billsUsage: false,
      invoiceDay: 1,
      now: new Date('2026-09-20T00:00:00Z'),
    });
    const prorated = byName(proratedView.rows);

    it('bills the part period at the start, then whole months on the invoice day', () => {
      expect(billing(prorated.ports.lastBilled)).toBe('2026-09-15 for 2026-09-15..2026-10-01');
      expect(billing(prorated.ports.nextBill)).toBe('2026-10-01 for 2026-10-01..2026-11-01');
      expect(proratedView.schedule[0].charges[0].total).toBe(160);
      // Both fees' part periods: 160 and 48.
      expect(proratedView.invoicedSoFar).toBe(208);
      // The part period, then twelve whole ones starting within the year.
      expect(prorated.ports.termValue).toBe(3760);
    });

    it("counts a fee's periods from its first invoice day", () => {
      expect(day(prorated.trial.endsAt)).toBe('2027-01-01');
      expect(prorated.trial.status).toBe('active');
    });
  });

  describe('month to month', () => {
    const monthToMonth = buildContractView({
      startsAt: utc('2025-09-01'),
      started: true,
      fees: [fee({ name: 'ports', amount: 300 })],
      billsUsage: false,
      term: term({
        phase: 'MonthToMonth',
        atEnd: 'MonthToMonth',
        renewMonths: undefined,
        currentTermStartsAt: utc('2025-09-01'),
        endsAt: utc('2026-09-01'),
      }),
      now,
    });

    it('carries on billing after the term', () => {
      const [row] = monthToMonth.rows;
      expect(row).toMatchObject({ status: 'active', endsAt: undefined });
      expect(billing(row.lastBilled)).toBe('2026-12-01 for 2026-12-01..2027-01-01');
      expect(billing(row.nextBill)).toBe('2027-01-01 for 2027-01-01..2027-02-01');
    });

    it('values the contract year, since the term is over', () => {
      expect(monthToMonth.window.kind).toBe('year');
      expect([day(monthToMonth.window.from), day(monthToMonth.window.to)]).toEqual([
        '2026-09-01',
        '2027-09-01',
      ]);
      expect(monthToMonth).toMatchObject({ termValue: 3600, invoicedSoFar: 1200 });
    });

    it('stops billing at its stop date, once it has one', () => {
      const stopping = buildContractView({
        startsAt: utc('2025-09-01'),
        started: true,
        fees: [fee({ name: 'ports', amount: 300 })],
        billsUsage: true,
        term: term({
          phase: 'MonthToMonth',
          atEnd: 'Stop',
          currentTermStartsAt: utc('2025-09-01'),
          endsAt: utc('2026-09-01'),
          stopsAt: utc('2027-02-01'),
        }),
        now,
      });
      const [row] = stopping.rows;
      expect(row).toMatchObject({ status: 'active', endReason: 'contractStop' });
      expect(day(row.endsAt)).toBe('2027-02-01');
      // January's is the last fee; the stop date's invoice has usage alone.
      expect(stopping.upcoming.map((invoice) => [day(invoice.date), invoice.total])).toEqual([
        ['2027-01-01', 300],
        ['2027-02-01', 0],
      ]);
    });
  });

  describe('stopped', () => {
    const stopped = buildContractView({
      startsAt: utc('2025-09-01'),
      started: true,
      fees: [
        oneTime('install', 2500),
        fee({ name: 'ports', amount: 300 }),
        fee({ name: 'ipv4', amount: 48, billingTiming: 'InArrears' }),
        fee({ name: 'trial', amount: 90, periods: 3 }),
      ],
      billsUsage: true,
      term: term({
        phase: 'Stopped',
        atEnd: 'Stop',
        renewMonths: undefined,
        currentTermStartsAt: utc('2025-09-01'),
        endsAt: utc('2026-09-01'),
      }),
      now,
    });
    const rows = byName(stopped.rows);

    it('ends every recurring fee when the contract stopped', () => {
      expect(rows.ports).toMatchObject({ status: 'ended', endReason: 'contractStop' });
      expect(day(rows.ports.endsAt)).toBe('2026-09-01');
      // In advance, the last charge was for the last month; in arrears, on the stop date.
      expect(billing(rows.ports.lastBilled)).toBe('2026-08-01 for 2026-08-01..2026-09-01');
      expect(billing(rows.ipv4.lastBilled)).toBe('2026-09-01 for 2026-08-01..2026-09-01');
      expect(rows.ports.nextBill).toBeUndefined();
      expect(rows.ipv4.nextBill).toBeUndefined();
    });

    it("keeps a fee's own end when it came first", () => {
      expect(rows.trial).toMatchObject({ status: 'ended', endReason: 'periods' });
      expect(day(rows.trial.endsAt)).toBe('2025-12-01');
    });

    it('has nothing more to invoice, and its last term all invoiced', () => {
      expect(stopped.upcoming).toEqual([]);
      expect(stopped.recurring).toEqual({ monthly: 0, quarterly: 0, annual: 0 });
      expect(rows.install.status).toBe('billed');
      expect(stopped.termValue).toBe(2500 + 3600 + 576 + 270);
      expect(stopped.invoicedSoFar).toBe(stopped.termValue);
    });
  });
});

/** One of the account's contract Offers, published unless `draft`. */
const contractOffer = (name: string, created: string, draft = false) =>
  ({
    metadata: {
      name,
      creationTimestamp: created,
      labels: { 'billing.miloapis.com/contract-billing-account': 'ba-test' },
    },
    spec: { launchStage: draft ? 'Draft' : 'GA', chargeTypes: ['Recurring'] },
  }) as unknown as ComMiloapisBillingV1Alpha1Offer;

describe('contractFeesVersion', () => {
  const startsAt = utc('2026-11-12');
  const now = new Date('2026-12-04T10:00:00Z');
  const version = (
    changes: Partial<Parameters<typeof contractFeesVersion>[0]> = {}
  ): ContractFeesVersion =>
    contractFeesVersion({
      contract: { startsAt, started: true },
      offerName: 'contract-v1',
      contractOffers: [contractOffer('contract-v1', '2026-11-10T09:00:00Z')],
      now,
      ...changes,
    });
  const summary = (value: ContractFeesVersion) => ({ ...value, feesFrom: day(value.feesFrom) });

  it('is the contract from its start when its fees were never changed', () => {
    expect(summary(version())).toEqual({
      feesFrom: '2026-11-12',
      amended: false,
      pending: false,
      known: true,
    });
  });

  it("takes a change that's waiting from the entitlement", () => {
    const pending = version({
      contract: { startsAt, started: true, changeAt: utc('2026-12-12') },
      offerName: 'contract-v2',
      contractOffers: [
        contractOffer('contract-v1', '2026-11-12T22:58:00Z'),
        contractOffer('contract-v2', '2026-11-20T15:00:00Z'),
      ],
    });
    expect(summary(pending)).toEqual({
      feesFrom: '2026-12-12',
      amended: true,
      pending: true,
      known: true,
    });
  });

  it('reads a change already made from the Offers: two versions, the current one published after the start', () => {
    const offers = [
      contractOffer('contract-v1', '2026-09-10T09:00:00Z'),
      contractOffer('contract-v2', '2026-10-20T15:00:00Z'),
    ];
    const past = version({
      contract: { startsAt: utc('2026-09-12'), started: true },
      offerName: 'contract-v2',
      contractOffers: offers,
    });
    // Published 20 October, so from the next billing date.
    expect(summary(past)).toEqual({
      feesFrom: '2026-11-12',
      amended: true,
      pending: false,
      known: true,
    });
  });

  it('takes effect on the invoice day for a contract billed on it', () => {
    const past = version({
      contract: { startsAt: utc('2026-09-12'), started: true },
      offerName: 'contract-v2',
      contractOffers: [
        contractOffer('contract-v1', '2026-09-10T09:00:00Z'),
        contractOffer('contract-v2', '2026-10-20T15:00:00Z'),
      ],
      invoiceDay: 1,
    });
    expect(day(past.feesFrom)).toBe('2026-11-01');
  });

  it("isn't amended when the contract was set up during its start day", () => {
    const sameDay = version({
      contractOffers: [contractOffer('contract-v1', '2026-11-12T22:58:00Z')],
    });
    expect(sameDay.amended).toBe(false);
  });

  it("isn't amended by fees changed before it started, or by a draft", () => {
    const before = version({
      offerName: 'contract-v2',
      contractOffers: [
        contractOffer('contract-v1', '2026-11-05T09:00:00Z'),
        contractOffer('contract-v2', '2026-11-10T09:00:00Z'),
      ],
    });
    expect(before.amended).toBe(false);
    const withDraft = version({
      contractOffers: [
        contractOffer('contract-draft', '2026-11-01T09:00:00Z', true),
        contractOffer('contract-v1', '2026-11-12T22:58:00Z'),
      ],
    });
    expect(withDraft.amended).toBe(false);
  });

  it("says when the Offers couldn't be read, so it can't tell", () => {
    expect(version({ contractOffers: undefined })).toMatchObject({ amended: false, known: false });
  });
});

describe('contractInvoicesSince', () => {
  const startsAt = utc('2026-11-12');

  it("is the contract's start when it was set up ahead", () => {
    const offers = [contractOffer('contract-v1', '2026-11-10T09:00:00Z')];
    expect(contractInvoicesSince(startsAt, offers)).toEqual(startsAt);
    expect(contractInvoicesSince(startsAt, undefined)).toEqual(startsAt);
  });

  it('is when its first version was published, for one set up during its start day', () => {
    const offers = [
      contractOffer('contract-v2', '2026-11-20T15:00:00Z'),
      contractOffer('contract-v1', '2026-11-12T22:58:00Z'),
      contractOffer('contract-draft', '2026-11-12T08:00:00Z', true),
    ];
    expect(contractInvoicesSince(startsAt, offers).toISOString()).toBe('2026-11-12T22:58:00.000Z');
  });
});

describe('buildContractView for a contract whose fees were changed', () => {
  // As on staging: started 12 November 2026, its fees changed afterwards,
  // the change waiting for the billing date on 12 December. Seen 4 December.
  const startsAt = utc('2026-11-12');
  const changeAt = utc('2026-12-12');
  const now = new Date('2026-12-04T10:00:00Z');
  const fees: ContractViewFee[] = [
    fee({ name: 'cabinets', amount: 5000 }),
    fee({ name: 'bandwidth', amount: 2694, billingTiming: 'InArrears' }),
    fee({ name: 'support', amount: 1500, interval: 'quarterly' }),
    // Three months from the contract's start, as billing counts them.
    { ...fee({ name: 'migration', amount: 400, periods: 3 }), endsAt: utc('2027-02-12') },
    // Its one period ends as the change takes effect.
    { ...fee({ name: 'trial', amount: 90, periods: 1 }), endsAt: utc('2026-12-12') },
  ];
  const pendingVersion: ContractFeesVersion = {
    feesFrom: changeAt,
    amended: true,
    pending: true,
    known: true,
  };
  const build = (changes: Partial<Parameters<typeof buildContractView>[0]> = {}) =>
    buildContractView({
      startsAt,
      started: true,
      fees,
      billsUsage: true,
      netDays: 30,
      version: pendingVersion,
      now,
      ...changes,
    });
  const view = build();
  const rows = byName(view.rows);

  it('starts the fees when the change takes effect, not at the contract start', () => {
    expect(view).toMatchObject({ amended: true, pending: true });
    expect(day(view.feesFrom)).toBe('2026-12-12');
    expect(rows.cabinets.status).toBe('pending');
    // In advance, the first bill is on the change; in arrears, a period later.
    expect(billing(rows.cabinets.nextBill)).toBe('2026-12-12 for 2026-12-12..2027-01-12');
    expect(billing(rows.bandwidth.nextBill)).toBe('2027-01-12 for 2026-12-12..2027-01-12');
    // A quarter counts from the change too.
    expect(billing(rows.support.nextBill)).toBe('2026-12-12 for 2026-12-12..2027-03-12');
  });

  it('has no last bill for any of them, whatever the earlier fees billed', () => {
    expect(view.rows.map((row) => row.lastBilled)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // Nothing is scheduled before the change.
    expect(view.schedule.every((invoice) => invoice.date >= changeAt)).toBe(true);
  });

  it('leaves fees in arrears off the invoice the change takes effect on', () => {
    const [next] = view.upcoming;
    expect(day(next.date)).toBe('2026-12-12');
    expect(next.charges.map((charge) => charge.name)).toEqual(['cabinets', 'support', 'migration']);
    // Not 7,694.00 and more: the bandwidth for 12 November to 11 December wasn't on the contract.
    expect(next.total).toBe(6900);
    // The usage before the change is billed with it.
    expect(next.billsUsage).toBe(true);
    expect(day(next.dueDate)).toBe('2027-01-11');
    expect(view.upcoming[1].charges.map((charge) => charge.name)).toEqual([
      'cabinets',
      'bandwidth',
      'migration',
    ]);
  });

  it('has no invoiced-so-far, and values the year from the change', () => {
    expect(view.invoicedSoFar).toBeUndefined();
    expect([view.window.kind, day(view.window.from), day(view.window.to)]).toEqual([
      'year',
      '2026-11-12',
      '2027-11-12',
    ]);
    expect(day(view.valueFrom)).toBe('2026-12-12');
    // Eleven months of cabinets and bandwidth, four quarters, two months of migration.
    expect(view.termValue).toBe(55000 + 29634 + 6000 + 800);
  });

  it("keeps counting a fee's periods from the contract's start", () => {
    expect(day(rows.migration.endsAt)).toBe('2027-02-12');
    // 12 December and 12 January: its third month, the first was before the change.
    expect(rows.migration.termValue).toBe(800);
    // A fee that ends as the change comes isn't one of the new ones.
    expect(rows.trial).toMatchObject({ status: 'active', nextBill: undefined, termValue: 0 });
  });

  it('puts the usage on the change date when no new fee is billed in advance', () => {
    const arrearsOnly = build({ fees: [fees[1]] });
    expect(
      arrearsOnly.upcoming.slice(0, 2).map((invoice) => [day(invoice.date), invoice.total])
    ).toEqual([
      ['2026-12-12', 0],
      ['2027-01-12', 2694],
    ]);
    expect(arrearsOnly.upcoming[0].billsUsage).toBe(true);
    // Without usage there's nothing known to put on it.
    expect(day(build({ fees: [fees[1]], billsUsage: false }).upcoming[0].date)).toBe('2027-01-12');
  });

  it('bills from the change once it has taken effect, still without invoiced-so-far', () => {
    const after = build({
      version: { ...pendingVersion, pending: false },
      now: new Date('2027-01-20T00:00:00Z'),
    });
    const later = byName(after.rows);
    expect(after).toMatchObject({ amended: true, pending: false });
    expect(later.cabinets.status).toBe('active');
    expect(billing(later.cabinets.lastBilled)).toBe('2027-01-12 for 2027-01-12..2027-02-12');
    expect(billing(later.bandwidth.lastBilled)).toBe('2027-01-12 for 2026-12-12..2027-01-12');
    expect(after.invoicedSoFar).toBeUndefined();
  });

  it('keeps the contract day of the month after a change', () => {
    // Started on the 31st, changed from the billing date on 28 February.
    const endOfMonth = buildContractView({
      startsAt: utc('2027-01-31'),
      started: true,
      fees: [fee({ name: 'ports', amount: 300 })],
      billsUsage: false,
      version: { feesFrom: utc('2027-02-28'), amended: true, pending: false, known: true },
      now: new Date('2027-03-05T00:00:00Z'),
    });
    const [row] = endOfMonth.rows;
    expect(billing(row.lastBilled)).toBe('2027-02-28 for 2027-02-28..2027-03-31');
    expect(billing(row.nextBill)).toBe('2027-03-31 for 2027-03-31..2027-04-30');
  });

  it("has no invoiced-so-far when it couldn't be told whether the fees changed", () => {
    const unknown = build({
      version: { feesFrom: startsAt, amended: false, pending: false, known: false },
    });
    expect(unknown).toMatchObject({ amended: false, pending: false });
    expect(unknown.invoicedSoFar).toBeUndefined();
    // The schedule is still the contract's from its start.
    expect(billing(byName(unknown.rows).cabinets.lastBilled)).toBe(
      '2026-11-12 for 2026-11-12..2026-12-12'
    );
  });
});

describe('contractValueWindow', () => {
  it('is the first contract year before the contract starts', () => {
    const window = contractValueWindow(utc('2027-01-31'), null, utc('2026-12-04'));
    expect([window.kind, day(window.from), day(window.to)]).toEqual([
      'year',
      '2027-01-31',
      '2028-01-31',
    ]);
  });

  it('turns over on the anniversary, not at the start of its month', () => {
    const startsAt = utc('2025-12-20');
    expect(day(contractValueWindow(startsAt, null, utc('2026-12-04')).from)).toBe('2025-12-20');
    expect(day(contractValueWindow(startsAt, null, utc('2026-12-20')).from)).toBe('2026-12-20');
  });
});

describe('termProgress', () => {
  it('says which month of the term now falls in', () => {
    expect(termProgress(term(), new Date('2026-12-04T10:00:00Z'))).toMatchObject({
      months: 12,
      month: 4,
    });
    expect(termProgress(term(), utc('2026-09-01'))).toMatchObject({ month: 1, share: 0 });
  });

  it("doesn't count a month until its day comes", () => {
    const midMonth = term({ currentTermStartsAt: utc('2026-09-15'), endsAt: utc('2027-09-15') });
    expect(termProgress(midMonth, utc('2026-12-04')).month).toBe(3);
    expect(termProgress(midMonth, utc('2026-12-15')).month).toBe(4);
  });

  it('stays within the term before it starts and after it ends', () => {
    expect(termProgress(term(), utc('2026-08-01'))).toMatchObject({ month: 1, share: 0 });
    expect(termProgress(term(), utc('2028-01-01'))).toMatchObject({ month: 12, share: 1 });
  });
});

describe('getContractTerm', () => {
  const account = (contractTerm: object | undefined): BillingAccount =>
    ({
      status: {
        contract: { startsAt: '2026-09-01T00:00:00Z', billingDayOfMonth: 1, term: contractTerm },
      },
    }) as BillingAccount;

  it('reads the term billing publishes on the account', () => {
    const read = getContractTerm(
      account({
        phase: 'InTerm',
        atEnd: 'Renew',
        months: 24,
        currentTermStartsAt: '2026-09-01T00:00:00Z',
        endsAt: '2028-09-01T00:00:00Z',
        renewalDueAt: '2028-06-03T00:00:00Z',
      })
    );
    // A renewal is as long as the first term unless it says otherwise.
    expect(read).toMatchObject({ phase: 'InTerm', months: 24, renewMonths: 24, renewals: 0 });
    expect(day(read?.renewalDueAt)).toBe('2028-06-03');
    expect(contractStopsAt(read)).toBeUndefined();
  });

  it('is null for a contract without a term', () => {
    expect(getContractTerm(account(undefined))).toBeNull();
    expect(getContractTerm({})).toBeNull();
  });

  it('stops at the end of its term once stopped', () => {
    const read = getContractTerm(
      account({
        phase: 'Stopped',
        atEnd: 'Stop',
        months: 12,
        currentTermStartsAt: '2025-09-01T00:00:00Z',
        endsAt: '2026-09-01T00:00:00Z',
      })
    );
    expect(day(contractStopsAt(read))).toBe('2026-09-01');
  });
});

describe('accountContractFees', () => {
  const offer = {
    spec: {
      chargeTypes: ['OneTime', 'Recurring'],
      servicePricingRefs: [],
      servicePricings: [
        {
          name: 'fee-ports',
          quantity: 4,
          spec: {
            chargeType: 'Recurring',
            amount: '300.00',
            displayName: 'Cross connect',
            tax: { code: 'txcd_10103001' },
          },
        },
        {
          name: 'fee-install',
          spec: { chargeType: 'OneTime', amount: '2500.00', tax: { taxable: false } },
        },
      ],
    },
  } as unknown as ComMiloapisBillingV1Alpha1Offer;

  const account: BillingAccount = {
    status: {
      discounts: [
        { name: 'fee-ports', percentage: 10 },
        { name: 'fee-support', percentage: 0 },
      ],
      contract: {
        startsAt: '2026-09-01T00:00:00Z',
        billingDayOfMonth: 1,
        fees: [
          {
            name: 'fee-install',
            displayName: 'Installation',
            chargeType: 'OneTime',
            amount: '2500.00',
            currency: 'USD',
            sku: 'SVC-INSTALL',
          },
          {
            name: 'fee-ports',
            displayName: 'Cross connect',
            chargeType: 'Recurring',
            amount: '300.00',
            currency: 'USD',
            quantity: 4,
            pricingUnit: 'port',
            interval: 'monthly',
            billingTiming: 'InArrears',
            periods: 36,
            serviceRef: 'colo.datumapis.com',
            sku: 'COLO-XC-FBR',
          },
          {
            name: 'fee-support',
            chargeType: 'Recurring',
            amount: '1500.00',
            currency: 'USD',
            interval: 'quarterly',
          },
        ],
      },
    },
  };

  it("reads the fees billing publishes on the account, with each fee's discount", () => {
    const [install, ports, support] = accountContractFees(account, offer);
    expect(ports).toMatchObject({
      name: 'fee-ports',
      label: 'Cross connect',
      chargeType: 'Recurring',
      amount: 300,
      quantity: 4,
      pricingUnit: 'port',
      sku: 'COLO-XC-FBR',
      serviceRef: 'colo.datumapis.com',
      discount: 10,
      interval: 'monthly',
      billingTiming: 'InArrears',
      periods: 36,
    });
    expect(install).toMatchObject({ label: 'Installation', chargeType: 'OneTime', quantity: 1 });
    expect(install.interval).toBeUndefined();
    // A 0% discount is no discount; a fee without a timing bills in advance.
    expect(support).toMatchObject({ label: 'fee-support', billingTiming: 'InAdvance' });
    expect(support.discount).toBeUndefined();
  });

  it("takes each fee's tax from the offer's pricing", () => {
    const [install, ports, support] = accountContractFees(account, offer);
    expect(ports.tax).toEqual({ code: 'txcd_10103001' });
    expect(install.tax).toEqual({ taxable: false });
    expect(support.tax).toBeUndefined();
    // Without the offer, the fees are still listed.
    expect(accountContractFees(account, null).map((fee) => fee.tax)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('has no fees for a published contract that only bills usage', () => {
    const usageOnly: BillingAccount = {
      status: { contract: { startsAt: '2026-09-01T00:00:00Z', billingDayOfMonth: 1 } },
    };
    expect(accountContractFees(usageOnly, offer)).toEqual([]);
  });

  it("falls back to the offer's fees before billing has published the contract", () => {
    const fees = accountContractFees({}, offer);
    expect(fees.map((fee) => fee.name)).toEqual(['fee-install', 'fee-ports']);
    expect(fees[1]).toMatchObject({ quantity: 4, tax: { code: 'txcd_10103001' } });
  });
});

describe('invoiceForBillingDate', () => {
  const invoice = (
    name: string,
    created: string,
    period: [start: string, end: string],
    status: NonNullable<Invoice['status']> = { phase: 'Paid', total: '100.00' }
  ): Invoice => ({
    metadata: { name, creationTimestamp: created },
    spec: { billingAccountRef: { name: 'ba-test' }, period: { start: period[0], end: period[1] } },
    status,
  });
  const match = (invoices: Invoice[], date: Date, since?: Date) =>
    invoiceForBillingDate(invoices, date, { since })?.metadata?.name;

  describe('for the staging account, set up during its start day', () => {
    const startsAt = utc('2026-11-12');
    // Issued at 18:57 for a charge on its own, before the account had a contract.
    const oneOff = invoice(
      'UIVSNUGJ-0001',
      '2026-11-12T18:57:00Z',
      ['2026-11-12T18:57:00Z', '2026-11-12T18:57:00Z'],
      { phase: 'Paid', total: '10000.00' }
    );
    // The contract's first invoice, for its first month.
    const first = invoice(
      'UIVSNUGJ-0003',
      '2026-11-12T23:03:00Z',
      ['2026-11-12T00:00:00Z', '2026-12-11T00:00:00Z'],
      { phase: 'Open', total: '22790.40' }
    );
    // For nothing. Its dates aren't known; here it's the earlier
    // subscription's last usage, closed as the contract began.
    const zero = invoice(
      'UIVSNUGJ-0002',
      '2026-11-12T23:03:00Z',
      ['2026-11-01T00:00:00Z', '2026-11-12T00:00:00Z'],
      { phase: 'Paid', total: '0' }
    );
    const invoices = [oneOff, zero, first];

    it("picks the contract's first invoice for its start date, not the earlier one-off", () => {
      expect(match(invoices, startsAt, startsAt)).toBe('UIVSNUGJ-0003');
      // The same once the page knows the contract was set up at 22:58.
      expect(match(invoices, startsAt, new Date('2026-11-12T22:58:00Z'))).toBe('UIVSNUGJ-0003');
      // And whatever period the zero invoice turns out to have.
      const zeroLength = { ...zero, spec: oneOff.spec };
      expect(match([oneOff, zeroLength, first], startsAt, startsAt)).toBe('UIVSNUGJ-0003');
    });

    it("gives no number when the contract's own invoice isn't there", () => {
      expect(match([oneOff], startsAt, startsAt)).toBeUndefined();
      expect(match([oneOff, { ...zero, spec: oneOff.spec }], startsAt, startsAt)).toBeUndefined();
    });

    it('gives none of them for a later billing date', () => {
      expect(match(invoices, utc('2026-12-12'), startsAt)).toBeUndefined();
    });
  });

  const date = utc('2026-12-01');
  const november: [string, string] = ['2026-11-01T00:00:00Z', '2026-11-30T00:00:00Z'];
  const december: [string, string] = ['2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z'];

  it('matches an invoice issued on the date for the period starting then', () => {
    const invoices = [
      invoice('november', '2026-11-01T00:04:00Z', november),
      invoice('december', '2026-12-01T00:06:00Z', december),
    ];
    expect(match(invoices, date)).toBe('december');
  });

  it('matches one issued on the date for the period that ended, a little late too', () => {
    expect(match([invoice('arrears', '2026-12-01T00:06:00Z', november)], date)).toBe('arrears');
    expect(match([invoice('late', '2026-12-02T09:00:00Z', november)], date)).toBe('late');
  });

  it('prefers the period starting on the date to the one ending on it', () => {
    const invoices = [
      invoice('arrears', '2026-12-01T00:01:00Z', november),
      invoice('advance', '2026-12-01T00:06:00Z', december),
    ];
    expect(match(invoices, date)).toBe('advance');
  });

  it("doesn't match on the issue date alone, or the period alone", () => {
    // Issued that day, for some other period.
    const other = invoice('other', '2026-12-01T00:06:00Z', [
      '2026-12-14T00:00:00Z',
      '2026-12-20T00:00:00Z',
    ]);
    expect(match([other], date)).toBeUndefined();
    // For the period, but issued weeks later, or before the date.
    expect(match([invoice('backfilled', '2026-12-20T00:00:00Z', november)], date)).toBeUndefined();
    expect(match([invoice('early', '2026-11-30T23:00:00Z', december)], date)).toBeUndefined();
  });

  it('skips invoices for no period, or less than a day', () => {
    const instant = invoice('instant', '2026-12-01T00:06:00Z', [
      '2026-12-01T00:00:00Z',
      '2026-12-01T00:00:00Z',
    ]);
    const hours = invoice('hours', '2026-12-01T00:06:00Z', [
      '2026-12-01T00:00:00Z',
      '2026-12-01T18:00:00Z',
    ]);
    const none = { ...invoice('none', '2026-12-01T00:06:00Z', december), spec: undefined };
    expect(match([instant, hours, none], date)).toBeUndefined();
  });

  it('skips invoices issued before the account went onto the contract', () => {
    const invoices = [invoice('before', '2026-12-01T09:00:00Z', december)];
    expect(match(invoices, date, new Date('2026-12-01T10:00:00Z'))).toBeUndefined();
    expect(match(invoices, date, date)).toBe('before');
  });

  it('passes over void invoices and ones with nothing to pay when there is another', () => {
    const invoices = [
      invoice('void', '2026-12-01T00:01:00Z', december, { phase: 'Void', total: '100.00' }),
      invoice('zero', '2026-12-01T00:02:00Z', december, { phase: 'Paid', total: '0' }),
      invoice('fees', '2026-12-01T00:03:00Z', december),
    ];
    expect(match(invoices, date)).toBe('fees');
    expect(match(invoices.slice(0, 2), date)).toBe('zero');
  });

  it("gives no number when two invoices fit equally, since there's no telling", () => {
    const invoices = [
      invoice('one', '2026-12-01T00:03:00Z', december),
      invoice('two', '2026-12-01T00:09:00Z', december),
    ];
    expect(match(invoices, date)).toBeUndefined();
    expect(match([], date)).toBeUndefined();
  });
});

describe('discountedRate', () => {
  it('takes a whole percent off a decimal rate, keeping every place', () => {
    expect(discountedRate('0.005', 10)).toBe('0.0045');
    expect(discountedRate('0.05', 10)).toBe('0.045');
    expect(discountedRate('0.000014', 25)).toBe('0.0000105');
    expect(discountedRate('10', 25)).toBe('7.5');
    expect(discountedRate('20.00', 50)).toBe('10');
  });

  it('leaves a free rate free, and takes everything off at 100%', () => {
    expect(discountedRate('0', 10)).toBe('0');
    expect(discountedRate('0.05', 100)).toBe('0');
  });

  it("returns the rate as it is without a discount, or when it isn't a plain decimal", () => {
    expect(discountedRate('0.0500', 0)).toBe('0.0500');
    expect(discountedRate('n/a', 10)).toBe('n/a');
  });
});

describe('contractUsageRates', () => {
  const list = [
    {
      metadata: { name: 'vcpu' },
      spec: {
        chargeType: 'Usage',
        displayName: 'vCPU hours',
        pricingUnit: 'hr',
        rates: [{ flat: '0.04' }],
      },
    },
  ] as unknown as ComMiloapisBillingV1Alpha1ServicePricing[];
  const offer = {
    spec: {
      chargeTypes: ['Recurring', 'Usage'],
      discount: { percentage: 10 },
      servicePricingRefs: [
        { name: 'memory' },
        { name: 'contract-vcpu' },
        { name: 'egress' },
        { name: 'gone' },
        { name: 'fee-ports' },
      ],
      servicePricings: [
        {
          name: 'memory',
          discount: { percentage: 10 },
          spec: {
            chargeType: 'Usage',
            displayName: 'Memory',
            serviceRef: 'compute.datumapis.com',
            pricingUnit: 'GB-hr',
            rates: [{ flat: '0.005' }],
          },
        },
        {
          name: 'contract-vcpu',
          spec: {
            chargeType: 'Usage',
            displayName: 'vCPU hours',
            serviceRef: 'compute.datumapis.com',
            pricingUnit: 'hr',
            basedOn: 'vcpu',
            rates: [{ flat: '0.036' }],
          },
        },
        {
          name: 'egress',
          discount: { percentage: 10 },
          spec: {
            chargeType: 'Usage',
            displayName: 'Network egress',
            pricingUnit: 'GB',
            rates: [
              {
                tiered: [
                  { upTo: '100', rate: '0' },
                  { upTo: '1000', rate: '0.10' },
                  { rate: '0.05' },
                ],
              },
            ],
          },
        },
        {
          // Its list pricing isn't on the price list any more.
          name: 'gone',
          spec: {
            chargeType: 'Usage',
            displayName: 'Archive storage',
            basedOn: 'archive',
            rates: [{ flat: '0.01' }],
          },
        },
        { name: 'fee-ports', spec: { chargeType: 'Recurring', amount: '300.00' } },
      ],
    },
  } as unknown as ComMiloapisBillingV1Alpha1Offer;
  const rates = contractUsageRates(offer, list);
  const byName = Object.fromEntries(rates.map((rate) => [rate.name, rate]));

  it("lists the offer's usage prices, the customer's own rates first, then by name", () => {
    expect(rates.map((rate) => rate.name)).toEqual(['gone', 'contract-vcpu', 'memory', 'egress']);
  });

  it("gives a customer's own rate beside the list one, and how far under it is", () => {
    expect(byName['contract-vcpu']).toMatchObject({
      label: 'vCPU hours',
      serviceRef: 'compute.datumapis.com',
      unit: 'hr',
      ownRate: true,
      discount: 0,
      belowList: 10,
    });
    expect(byName['contract-vcpu'].rate).toMatchObject({ low: '0.036', high: '0.036' });
    expect(byName['contract-vcpu'].listRate).toMatchObject({ low: '0.04', high: '0.04' });
  });

  it('takes the discount off a list rate for what the customer pays', () => {
    expect(byName.memory).toMatchObject({ ownRate: false, discount: 10, belowList: 10 });
    expect(byName.memory.rate?.low).toBe('0.0045');
    expect(byName.memory.listRate?.low).toBe('0.005');
  });

  it('gives a tiered price its range and every band', () => {
    const { rate, listRate, belowList, unit, serviceRef } = byName.egress;
    expect([unit, serviceRef]).toEqual(['GB', undefined]);
    expect(rate).toMatchObject({ low: '0', high: '0.09', tiered: true });
    expect(rate?.lines).toEqual([
      { label: { band: { upTo: '100' } }, amount: '0' },
      { label: { band: { upTo: '1000' } }, amount: '0.09' },
      { label: { band: { over: '1000' } }, amount: '0.045' },
    ]);
    expect(listRate).toMatchObject({ low: '0', high: '0.10' });
    // Several rates each: no one figure to compare.
    expect(belowList).toBeUndefined();
  });

  it("has no list rate for an own rate whose list pricing isn't known", () => {
    expect(byName.gone).toMatchObject({ ownRate: true, listRate: undefined, belowList: undefined });
    expect(byName.gone.rate?.low).toBe('0.01');
  });

  it('is empty without an offer', () => {
    expect(contractUsageRates(null, list)).toEqual([]);
  });
});
