import type { ContractFee } from './contract';
import { contractInvoiceSchedule, notableInvoices, upcomingInvoices } from './contract-schedule';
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

const day = (date: Date) => date.toISOString().slice(0, 10);

describe('contractInvoiceSchedule', () => {
  // A contract starting 12 November 2026, net 30: one-time fees, a
  // quarterly and an annual fee in arrears, and a monthly one in advance.
  const startsAt = new Date('2026-11-12T00:00:00Z');
  const fees = [
    fee({ name: 'setup', chargeType: 'OneTime', amount: 2500, interval: undefined }),
    fee({ name: 'support', amount: 20000, interval: 'quarterly', billingTiming: 'InArrears' }),
    fee({ name: 'link', amount: 6000, interval: 'annual', billingTiming: 'InArrears' }),
    fee({ name: 'ports', amount: 300 }),
  ];
  const schedule = contractInvoiceSchedule({ startsAt, fees, billsUsage: true, netDays: 30 });
  const on = (date: string) => schedule.find((invoice) => day(invoice.date) === date);
  const names = (date: string) => on(date)?.charges.map((charge) => charge.name);

  it('invoices one-time fees and fees in advance when the contract starts', () => {
    expect(names('2026-11-12')).toEqual(['setup', 'ports']);
    expect(on('2026-11-12')).toMatchObject({ total: 2800, billsUsage: false });
    expect(day(on('2026-11-12')?.dueDate as Date)).toBe('2026-12-12');
  });

  it('invoices fees in arrears at the end of their own period, with usage', () => {
    expect(names('2026-12-12')).toEqual(['ports']);
    expect(on('2026-12-12')?.billsUsage).toBe(true);
    expect(names('2027-02-12')).toEqual(['support', 'ports']);
    const support = on('2027-02-12')?.charges[0];
    expect([day(support?.period?.from as Date), day(support?.period?.to as Date)]).toEqual([
      '2026-11-12',
      '2027-02-12',
    ]);
    expect(names('2027-11-12')).toEqual(['support', 'link', 'ports']);
    expect(on('2027-11-12')?.total).toBe(26300);
  });

  it('covers every month for a year, since usage is billed monthly', () => {
    expect(schedule).toHaveLength(13);
  });

  it("leaves out months with nothing to invoice when usage isn't billed", () => {
    const quarterly = contractInvoiceSchedule({
      startsAt,
      fees: [
        fee({ name: 'support', amount: 900, interval: 'quarterly', billingTiming: 'InArrears' }),
      ],
      billsUsage: false,
    });
    expect(quarterly.map((invoice) => day(invoice.date))).toEqual([
      '2027-02-12',
      '2027-05-12',
      '2027-08-12',
      '2027-11-12',
    ]);
    expect(quarterly[0].dueDate).toBeUndefined();
  });

  it('bills on the last day of a shorter month', () => {
    const [, february] = contractInvoiceSchedule({
      startsAt: new Date('2027-01-31T00:00:00Z'),
      fees: [fee({ name: 'ports' })],
      billsUsage: false,
      months: 1,
    });
    expect(day(february.date)).toBe('2027-02-28');
  });

  it("takes each fee's discount off", () => {
    const [first] = contractInvoiceSchedule({
      startsAt,
      fees: [fee({ name: 'ports', amount: 300, quantity: 2, discount: 10 })],
      billsUsage: false,
    });
    expect(first.total).toBe(540);
  });
});

describe('upcoming and notable invoices', () => {
  const startsAt = new Date('2026-11-12T00:00:00Z');
  const schedule = contractInvoiceSchedule({
    startsAt,
    fees: [
      fee({ name: 'ports' }),
      fee({ name: 'support', interval: 'quarterly', billingTiming: 'InArrears' }),
    ],
    billsUsage: true,
  });

  it('leaves out the invoices already dated', () => {
    const upcoming = upcomingInvoices(schedule, new Date('2026-11-12T23:00:00Z'));
    expect(day(upcoming[0].date)).toBe('2026-12-12');
  });

  it('points out the next invoice and those charging a longer fee', () => {
    const upcoming = upcomingInvoices(schedule, new Date('2026-11-12T23:00:00Z'));
    expect(notableInvoices(upcoming).map((invoice) => day(invoice.date))).toEqual([
      '2026-12-12',
      '2027-02-12',
      '2027-05-12',
      '2027-08-12',
    ]);
  });
});

describe('fees with renewals', () => {
  const startsAt = new Date('2026-11-12T00:00:00Z');
  const charged = (billingTiming: 'InAdvance' | 'InArrears') =>
    contractInvoiceSchedule({
      startsAt,
      fees: [fee({ name: 'promo', billingTiming, periods: 3 })],
      billsUsage: false,
    }).map((invoice) => day(invoice.date));

  it('stop after their last period, billed in advance', () => {
    expect(charged('InAdvance')).toEqual(['2026-11-12', '2026-12-12', '2027-01-12']);
  });

  it('stop after their last period, billed in arrears', () => {
    expect(charged('InArrears')).toEqual(['2026-12-12', '2027-01-12', '2027-02-12']);
  });
});

describe('a contract billed on the invoice day', () => {
  // Starting 15 November 2026 and billed on the 1st: the first period runs
  // to the next billing date and is prorated, then periods are whole.
  const startsAt = new Date('2026-11-15T00:00:00Z');
  const schedule = contractInvoiceSchedule({
    startsAt,
    fees: [
      fee({ name: 'setup', chargeType: 'OneTime', amount: 2500, interval: undefined }),
      fee({ name: 'ports', amount: 300, periods: 2 }),
      fee({ name: 'support', amount: 900, interval: 'quarterly', billingTiming: 'InArrears' }),
    ],
    billsUsage: true,
    invoiceDay: 1,
  });
  const on = (date: string) => schedule.find((invoice) => day(invoice.date) === date);
  const charge = (date: string, name: string) => on(date)?.charges.find((c) => c.name === name);

  it('invoices the start with one-time fees and a prorated first month', () => {
    // 15 November to 1 December is 16 of November's 30 days.
    expect(on('2026-11-15')?.charges.map((c) => c.name)).toEqual(['setup', 'ports']);
    expect(charge('2026-11-15', 'ports')).toMatchObject({ total: 160 });
    expect(day(charge('2026-11-15', 'ports')?.period?.to as Date)).toBe('2026-12-01');
  });

  it('then bills whole periods on the invoice day, renewals after the prorated one', () => {
    expect(charge('2026-12-01', 'ports')?.total).toBe(300);
    expect(charge('2027-01-01', 'ports')?.total).toBe(300);
    expect(charge('2027-02-01', 'ports')).toBeUndefined();
    expect(on('2027-02-01')?.billsUsage).toBe(true);
  });

  it('bills a quarterly fee in arrears at the quarter, prorated for the part quarter', () => {
    // 15 November to 1 January is 47 of the quarter's 92 days.
    expect(charge('2027-01-01', 'support')?.total).toBe(459.78);
    expect(charge('2027-04-01', 'support')?.total).toBe(900);
  });
});

describe('a contract saved after it starts', () => {
  // Starting 15 November 2026 and billed on the 1st, saved 3 December.
  const startsAt = new Date('2026-11-15T00:00:00Z');
  const movedAt = new Date('2026-12-03T10:00:00Z');
  const schedule = contractInvoiceSchedule({
    startsAt,
    fees: [
      fee({ name: 'setup', chargeType: 'OneTime', amount: 2500, interval: undefined }),
      fee({ name: 'ports', amount: 3000 }),
      fee({ name: 'support', amount: 900, interval: 'quarterly', billingTiming: 'InArrears' }),
    ],
    billsUsage: true,
    invoiceDay: 1,
    movedAt,
  });
  const on = (date: string) => schedule.find((invoice) => day(invoice.date) === date);
  const charge = (date: string, name: string) => on(date)?.charges.find((c) => c.name === name);

  it('invoices when it is saved, charged from the start to the first billing date after', () => {
    expect(day(schedule[0].date)).toBe('2026-12-03');
    expect(on('2026-12-03')?.charges.map((c) => c.name)).toEqual(['setup', 'ports']);
    // 16 of November's 30 days, and all of December.
    expect(charge('2026-12-03', 'ports')).toMatchObject({ total: 4600 });
    const period = charge('2026-12-03', 'ports')?.period;
    expect([day(period?.from as Date), day(period?.to as Date)]).toEqual([
      '2026-11-15',
      '2027-01-01',
    ]);
  });

  it('skips the billing dates already passed, then bills as usual', () => {
    expect(on('2026-12-01')).toBeUndefined();
    expect(charge('2027-01-01', 'ports')?.total).toBe(3000);
    expect(charge('2027-01-01', 'support')?.total).toBe(459.78);
    expect(schedule).toHaveLength(13);
  });

  it('runs a contract billed on its start day past a billing date already passed', () => {
    const [first, next] = contractInvoiceSchedule({
      startsAt: new Date('2026-11-02T00:00:00Z'),
      fees: [fee({ name: 'ports', amount: 3000 })],
      billsUsage: false,
      movedAt,
    });
    // 2 November to 2 January: two whole months.
    expect([day(first.date), first.total]).toEqual(['2026-12-03', 6000]);
    expect([day(next.date), next.total]).toEqual(['2027-01-02', 3000]);
  });
});

describe('a contract billed on a day of its own', () => {
  it('bills on that day like the invoice day, quarterly fees in January, April, July and October', () => {
    const schedule = contractInvoiceSchedule({
      startsAt: new Date('2026-12-03T00:00:00Z'),
      fees: [
        fee({ name: 'ports', amount: 3100 }),
        fee({ name: 'support', amount: 9200, interval: 'quarterly' }),
      ],
      billsUsage: false,
      invoiceDay: 1,
    });
    // 29 of December's 31 days, and 29 of the quarter's 92.
    expect(schedule[0].charges.map((c) => [c.name, c.total])).toEqual([
      ['ports', 2900],
      ['support', 2900],
    ]);
    const days = contractInvoiceSchedule({
      startsAt: new Date('2026-11-15T00:00:00Z'),
      fees: [fee({ name: 'support', amount: 900, interval: 'quarterly' })],
      billsUsage: false,
      invoiceDay: 20,
    }).map((invoice) => day(invoice.date));
    expect(days).toEqual(['2026-11-15', '2027-01-20', '2027-04-20', '2027-07-20', '2027-10-20']);
  });
});

describe('a fee with renewals on a contract saved after it starts', () => {
  // A one-month fee from 31 January 2027, which ends 28 February, saved 3 March.
  const startsAt = new Date('2027-01-31T00:00:00Z');
  const movedAt = new Date('2027-03-03T10:00:00Z');
  const charged = (billingTiming: 'InAdvance' | 'InArrears') =>
    contractInvoiceSchedule({
      startsAt,
      fees: [fee({ name: 'promo', billingTiming, periods: 1 })],
      billsUsage: false,
      movedAt,
    });

  it('charges only up to the end of its last period', () => {
    const schedule = charged('InAdvance');
    expect(schedule).toHaveLength(1);
    const [charge] = schedule[0].charges;
    expect(charge.total).toBe(100);
    expect([day(charge.period?.from as Date), day(charge.period?.to as Date)]).toEqual([
      '2027-01-31',
      '2027-02-28',
    ]);
    expect(schedule.reduce((sum, invoice) => sum + invoice.total, 0)).toBe(100);
  });

  it('puts a fee in arrears that has already ended on the first invoice', () => {
    const schedule = charged('InArrears');
    expect(schedule.map((invoice) => [day(invoice.date), invoice.total])).toEqual([
      ['2027-03-03', 100],
    ]);
  });
});
