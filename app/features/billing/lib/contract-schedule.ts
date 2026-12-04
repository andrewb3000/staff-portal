import {
  addMonthsClamped,
  discountedFeeTotal,
  feeEndsAt,
  feeFirstPeriodEnd,
  firstPeriodCharge,
  firstPeriodEnd,
  intervalMonths,
  startOfUtcDay,
  type ContractFee,
  type FeeInterval,
} from './contract';

/**
 * When a contract's charges will be invoiced and fall due, worked out from
 * its fees the way the billing provider bills them:
 *
 * - a one-time fee on the contract's start date;
 * - a recurring fee billed in advance at the start of each of its periods,
 *   and one billed in arrears at the end of each;
 * - usage at the end of every month;
 *
 * all on the contract's billing day, a month, quarter or year apart, and on
 * the last day of a shorter month for the 29th to 31st. Payment is due the
 * account's net days after.
 *
 * A contract billed on a set day (the account's invoice day, or its own)
 * has a prorated first period, from its start to each fee's first billing
 * date. A contract set after it starts is charged from its start anyway:
 * its first invoice is sent when it's set, and each fee's first period runs
 * to its first billing date after that.
 *
 * It's an estimate: invoices can be issued a little after their date, and
 * amounts are before tax and any Offer-wide discount.
 */

/** One fee's charge on an invoice, for one of its periods. */
export interface ScheduledCharge {
  name: string;
  label: string;
  chargeType: ContractFee['chargeType'];
  interval?: FeeInterval;
  /** What it charges, after its own discount. */
  total: number;
  /** The period a recurring fee is charged for. */
  period?: { from: Date; to: Date };
  /**
   * Set when the charge is for part of the fee's period, cut short by a stop
   * or a change of fees: what the whole period would have charged.
   */
  wholeTotal?: number;
}

/** An invoice the contract will produce. */
export interface ScheduledInvoice {
  date: Date;
  /** When it's due, when the account has net days. */
  dueDate?: Date;
  charges: ScheduledCharge[];
  /** The fixed charges' total. */
  total: number;
  /** Whether usage is billed on it too, so the total isn't all of it. */
  billsUsage: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The contract's invoices from its first through `months` months later,
 * each with the fixed charges on it. Months with nothing fixed are kept
 * when the contract bills usage, since usage is invoiced every month.
 */
export const contractInvoiceSchedule = ({
  startsAt,
  fees,
  billsUsage,
  netDays,
  invoiceDay,
  movedAt,
  months = 12,
}: {
  startsAt: Date;
  fees: ContractFee[];
  billsUsage: boolean;
  netDays?: number;
  /** Set when the contract bills on a set day (the invoice day or its own), not its start's. */
  invoiceDay?: number;
  /**
   * When the account moves onto the contract, for one set after it starts:
   * its first invoice is then, and billing dates before it have passed.
   */
  movedAt?: Date;
  months?: number;
}): ScheduledInvoice[] => {
  const moved = movedAt && movedAt > startsAt ? movedAt : startsAt;
  // The first invoice: the start, or the day it's set, once that's later.
  const firstDate = moved > startsAt ? startOfUtcDay(moved) : startsAt;
  // The monthly billing dates after it, which usage is invoiced on.
  const first = firstPeriodEnd(startsAt, 1, invoiceDay, moved);
  const monthly = (k: number) =>
    invoiceDay
      ? addMonthsUtc(first, k)
      : addMonthsClamped(startsAt, monthsBetween(startsAt, first) + k);
  const dates = [firstDate, ...Array.from({ length: months }, (_, k) => monthly(k))];
  const horizon = dates[dates.length - 1].getTime();
  const byDate = new Map<number, ScheduledCharge[]>(dates.map((date) => [date.getTime(), []]));
  const add = (date: Date, charge: ScheduledCharge) => {
    if (date.getTime() <= horizon) byDate.get(date.getTime())?.push(charge);
  };

  for (const fee of fees) {
    const base = {
      name: fee.name,
      label: fee.label,
      chargeType: fee.chargeType,
      interval: fee.interval,
      total: discountedFeeTotal(fee),
    };
    if (fee.chargeType === 'OneTime') {
      add(firstDate, base);
      continue;
    }
    const every = intervalMonths(fee.interval);
    const inAdvance = (fee.billingTiming ?? 'InAdvance') === 'InAdvance';
    // A fee with renewals stops after its last period: one billed in
    // advance isn't charged at its end, one in arrears is, for the last.
    const endsAt = fee.periods
      ? feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay).getTime()
      : Infinity;
    // Its billing date `n` periods after its first period ends: its first
    // billing date after the move, or its own end when that's sooner.
    const firstEnd = feeFirstPeriodEnd(startsAt, fee, invoiceDay, moved);
    const after = (n: number) =>
      invoiceDay
        ? addMonthsUtc(firstEnd, n * every)
        : addMonthsClamped(startsAt, monthsBetween(startsAt, firstEnd) + n * every);
    const periods: { from: Date; to: Date; total: number }[] = [
      {
        from: startsAt,
        to: firstEnd,
        total: firstPeriodCharge(base.total, startsAt, firstEnd, every, invoiceDay),
      },
    ];
    // The last date in the window starts a period mostly beyond it; it's
    // still invoiced then, so it's kept.
    for (let n = 0; after(n).getTime() <= horizon && after(n).getTime() < endsAt; n++) {
      periods.push({ from: after(n), to: after(n + 1), total: base.total });
    }
    for (const period of periods) {
      // The first period is invoiced when the contract is set, or at its
      // end; an end that has already passed goes on that first invoice.
      const at = inAdvance
        ? period.from === startsAt
          ? firstDate
          : period.from
        : period.to <= moved
          ? firstDate
          : period.to;
      add(at, {
        ...base,
        total: period.total,
        period: { from: period.from, to: period.to },
      });
    }
  }

  return dates.flatMap((date, k): ScheduledInvoice[] => {
    const charges = byDate.get(date.getTime()) ?? [];
    const usage = billsUsage && k > 0;
    if (charges.length === 0 && !usage) return [];
    return [
      {
        date,
        dueDate: netDays === undefined ? undefined : new Date(date.getTime() + netDays * DAY_MS),
        charges,
        total: Math.round(charges.reduce((sum, charge) => sum + charge.total, 0) * 100) / 100,
        billsUsage: usage,
      },
    ];
  });
};

/** `months` months after a billing date, on the same day (1 to 28). */
const addMonthsUtc = (date: Date, months: number) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, date.getUTCDate()));

/** How many months on from `from` a billing date counted from it is. */
const monthsBetween = (from: Date, to: Date) =>
  (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();

/** The schedule's invoices still to come: those dated after `now`. */
export const upcomingInvoices = (schedule: ScheduledInvoice[], now: Date) =>
  schedule.filter((invoice) => invoice.date.getTime() > now.getTime());

/**
 * The invoices worth pointing out: the next one, and any later one that
 * charges a one-time, quarterly or annual fee, which differ from the
 * monthly run. Up to `max`, in date order.
 */
export const notableInvoices = (upcoming: ScheduledInvoice[], max = 4) =>
  upcoming
    .filter(
      (invoice, index) =>
        index === 0 ||
        invoice.charges.some(
          (charge) =>
            charge.chargeType === 'OneTime' || (charge.interval && charge.interval !== 'monthly')
        )
    )
    .slice(0, max);
