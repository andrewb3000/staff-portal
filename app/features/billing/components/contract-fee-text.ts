import { formatServicePeriod, type ServicePeriod } from '../lib/charges';
import { intervalMonths, type FeeBillingTiming, type FeeInterval } from '../lib/contract';
import type { RateSlotLabel } from '../lib/contract-usage';
import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';

/**
 * How contract fees read in the staff portal: what one charges and how
 * often, and when it's invoiced. Shared by the contract editor, its price
 * list, the account's contract and draft cards and its Contract page.
 */

/** A fee's amount and how often it's charged, e.g. "$300.00 / quarter" or "$1,500.00 once". */
export const feeChargeText = (
  amount: string,
  fee: { chargeType: 'OneTime' | 'Recurring'; interval?: FeeInterval }
): string => {
  if (fee.chargeType === 'OneTime') return t`${amount} once`;
  switch (fee.interval) {
    case 'quarterly':
      return t`${amount} / quarter`;
    case 'annual':
      return t`${amount} / year`;
    default:
      return t`${amount} / month`;
  }
};

/** When a recurring fee is invoiced, as a short phrase: "billed in advance". */
export const billingTimingText = (timing: FeeBillingTiming): string =>
  timing === 'InArrears' ? t`billed in arrears` : t`billed in advance`;

/**
 * What recurring fees charge each period, e.g. "$1,000.00 a month and
 * $600.00 a year", from totals already formatted. Intervals with nothing to
 * charge are left out; empty when none has.
 */
export const recurringTotalsText = (totals: Partial<Record<FeeInterval, string>>): string => {
  const parts = [
    totals.monthly ? t`${totals.monthly} a month` : null,
    totals.quarterly ? t`${totals.quarterly} a quarter` : null,
    totals.annual ? t`${totals.annual} a year` : null,
  ].filter((part): part is string => Boolean(part));
  return new Intl.ListFormat(i18n.locale || undefined, { type: 'conjunction' }).format(parts);
};

/** What a rate amount prices, in words, e.g. "runtime_class general-purpose, up to 100". */
export const rateSlotText = (label: RateSlotLabel) => {
  const parts: string[] = [];
  if (label.match) parts.push(`${label.match.dimension} ${label.match.value}`);
  else if (label.rest) parts.push(t`everything else`);
  if (label.band === 'all') {
    parts.push(t`all usage`);
  } else if (label.band && 'upTo' in label.band) {
    const upTo = label.band.upTo;
    parts.push(t`up to ${upTo}`);
  } else if (label.band) {
    const over = label.band.over;
    parts.push(t`over ${over}`);
  }
  return parts.length > 0 ? parts.join(', ') : t`per unit`;
};

/** How long a fee with renewals runs, e.g. "for 36 months" or "for 1 year". */
export const periodsText = (periods: number, interval: FeeInterval | undefined): string => {
  switch (interval) {
    case 'quarterly':
      return periods === 1 ? t`for 1 quarter` : t`for ${periods} quarters`;
    case 'annual':
      return periods === 1 ? t`for 1 year` : t`for ${periods} years`;
    default:
      return periods === 1 ? t`for 1 month` : t`for ${periods} months`;
  }
};

/** What a fee's renewals count, shown after the number: "months", "quarters" or "years". */
export const periodUnitText = (interval: FeeInterval | undefined): string =>
  interval === 'quarterly' ? t`quarters` : interval === 'annual' ? t`years` : t`months`;

/**
 * A one-time fee's supply date as its details show it, e.g. "Supply date
 * Mar 3, 2027" or "Supply date Mar 3, 2027 – Mar 5, 2027".
 */
export const supplyDateText = (period: ServicePeriod): string =>
  t`Supply date ${formatServicePeriod(period)}`;

type FeeKind = { chargeType: 'OneTime' | 'Recurring'; interval?: FeeInterval };

/** How often a fee is charged, on its own: "Monthly", "Quarterly", "Annually" or "Once". */
export const feeIntervalLabel = (fee: FeeKind): string => {
  if (fee.chargeType === 'OneTime') return t`Once`;
  switch (fee.interval) {
    case 'quarterly':
      return t`Quarterly`;
    case 'annual':
      return t`Annually`;
    default:
      return t`Monthly`;
  }
};

/** When a fee is invoiced, under its interval: "in advance", "in arrears" or "at contract start". */
export const feeTimingLabel = (fee: FeeKind & { billingTiming?: FeeBillingTiming }): string =>
  fee.chargeType === 'OneTime'
    ? t`at offer start`
    : fee.billingTiming === 'InArrears'
      ? t`in arrears`
      : t`in advance`;

/** What a fee's amount is for, under the amount: "per month", "per quarter", "per year" or "one time". */
export const feePerText = (fee: FeeKind): string => {
  if (fee.chargeType === 'OneTime') return t`one time`;
  switch (fee.interval) {
    case 'quarterly':
      return t`per quarter`;
    case 'annual':
      return t`per year`;
    default:
      return t`per month`;
  }
};

/** How long a fee with periods runs, in months: "3 months" for three monthly periods or one quarter. */
export const feeMonthsText = (periods: number, interval: FeeInterval | undefined): string => {
  const months = periods * intervalMonths(interval);
  return plural(months, { one: '# month', other: '# months' });
};

/**
 * What recurring fees charge each period, one phrase per interval:
 * "$1,000.00 per month", "$600.00 per year". Intervals with nothing to
 * charge are left out.
 */
export const recurringPerTexts = (totals: Partial<Record<FeeInterval, string>>): string[] =>
  [
    totals.monthly ? t`${totals.monthly} per month` : null,
    totals.quarterly ? t`${totals.quarterly} per quarter` : null,
    totals.annual ? t`${totals.annual} per year` : null,
  ].filter((part): part is string => Boolean(part));
