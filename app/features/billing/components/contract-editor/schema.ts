import {
  CHARGE_PERIOD_MAX_YEARS_AHEAD,
  CHARGE_PERIOD_MAX_YEARS_BACK,
  CHARGE_PERIOD_MAX_YEARS_LONG,
  formatUtcDay,
  servicePeriodShapeProblems,
  type ServicePeriodProblem,
} from '../../lib/charges';
import {
  contractInvoiceDay,
  contractStartFromDate,
  feeEndedBefore,
  contractStartProblem,
  isBillingDayOfMonth,
  MAX_CONTRACT_BACKDATE_DAYS,
  MAX_CONTRACT_FEES,
  MAX_CONTRACT_LEAD_DAYS,
  MAX_FEE_PERIODS,
  parseAmount,
  parsePeriods,
  type ContractFee,
  type FeeInterval,
} from '../../lib/contract';
import type { ListFeeRow } from '../../lib/contract-list-fees';
import { RATE_AMOUNT_PATTERN, type UsageRow } from '../../lib/contract-usage';
import { t } from '@lingui/core/macro';
import { z } from 'zod';

/** What staff are told about a one-time fee's supply date billing would refuse. */
const servicePeriodProblemText = (problem: ServicePeriodProblem): string => {
  switch (problem.problem) {
    case 'missing':
      return problem.field === 'start' ? t`Pick a start date.` : t`Pick an end date.`;
    case 'before-start':
      return t`The end can't be before the start.`;
    case 'too-long':
      return t`A supply date can be up to ${CHARGE_PERIOD_MAX_YEARS_LONG} years long.`;
    case 'too-far-back':
      return t`A supply date can start up to ${CHARGE_PERIOD_MAX_YEARS_BACK} years ago.`;
    case 'too-far-ahead':
      return t`A supply date can end up to ${CHARGE_PERIOD_MAX_YEARS_AHEAD} years from now.`;
  }
};

/** The service picker's value for a fee that isn't for any one service. */
export const NO_SERVICE = 'none';

/** Most of one fee a contract can charge, as billing allows. */
export const MAX_FEE_QUANTITY = 10000;

const isFeeQuantity = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_FEE_QUANTITY;
};

const DISCOUNT_PATTERN = /^(100|[1-9]?\d)$/;

/** Most characters a tax code can have, as billing allows. */
export const MAX_TAX_CODE = 64;

/** A tax code as billing takes it (ServicePricing spec.tax.code), or empty. */
const TAX_CODE_PATTERN = /^([A-Za-z0-9][A-Za-z0-9_.-]*)?$/;

type FeeTax = NonNullable<ContractFee['tax']>;

/**
 * A fee row's tax, as its pricing takes it: never taxed, a tax code, or
 * unset for the account's default. A code is ignored when it isn't taxable.
 */
export const rowTax = (row: { taxCode: string; notTaxable: boolean }): FeeTax | undefined => {
  const code = row.taxCode.trim();
  return row.notTaxable ? { taxable: false } : code ? { code } : undefined;
};

/** A fee row's tax fields, for a fee's tax, as the add charge form reads a charge's. */
export const taxFields = (tax: ContractFee['tax']) => ({
  taxCode: tax?.taxable === false ? '' : (tax?.code ?? ''),
  notTaxable: tax?.taxable === false,
});

/** Whether two fees are taxed the same: taxable or not, with the same code. */
const sameTax = (a: ContractFee['tax'], b: ContractFee['tax']) =>
  (a?.taxable === false) === (b?.taxable === false) &&
  (a?.taxable === false || (a?.code ?? '') === (b?.code ?? ''));

/**
 * A meter's row in the form. Unlike the lib's UsageRow, an empty amount
 * means the list rate, so a row with no amounts is billed at list rates.
 */
const usageRowSchema = z.object({
  metric: z.string(),
  selected: z.boolean(),
  pricingName: z.string(),
  discount: z.string(),
  amounts: z.array(z.string()),
  currentPricing: z.string().optional(),
});

/** When a recurring fee is invoiced: a term of the contract, on the Offer's reference. */
const billingTimingSchema = z.enum(['InAdvance', 'InArrears']);

/**
 * A one-time fee's supply date, as the add charge form has it: unticked, its
 * period is the day it's charged. Kept on any other row, and ignored.
 */
const supplyDateFields = {
  setPeriod: z.boolean(),
  periodStart: z.string(),
  periodEnd: z.string(),
};

/** A list fee's row in the form; an empty amount means the list amount. */
const listFeeRowSchema = z.object({
  name: z.string(),
  selected: z.boolean(),
  quantity: z.string(),
  discount: z.string(),
  amount: z.string(),
  billingTiming: billingTimingSchema,
  /** Renewals: how many periods a recurring fee runs for; empty for no end. */
  periods: z.string(),
  ...supplyDateFields,
  currentPricing: z.string().optional(),
});

/** Renewals as typed: empty for no end, or a whole number billing accepts. */
const isPeriods = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 1 && n <= MAX_FEE_PERIODS;
};

/**
 * The contract form's schema. A new contract needs a start date to publish;
 * `isDraft` says when the form is being saved as a draft instead, which can
 * leave it for later (it's read at validation, as the button decides).
 */
export const buildContractSchema = (
  needsStart: boolean,
  allowOneTime: boolean,
  now: Date,
  isDraft: () => boolean = () => false,
  /** List fees priced per contract, which need the customer's own amount. */
  pricedPerContract: ReadonlySet<string> = new Set(),
  /**
   * For a new contract's fees with renewals: the account's invoice day, and
   * each recurring list fee's interval, to tell when a fee would end.
   */
  feeEnds: { invoiceDay?: number; listFeeIntervals?: ReadonlyMap<string, FeeInterval> } = {}
) =>
  z
    .object({
      fees: z.array(
        z.object({
          label: z
            .string()
            .trim()
            .min(1, t`Name the fee, as invoices show it.`),
          chargeType: z.enum(['OneTime', 'Recurring']),
          // For a recurring fee: how often it's charged, and when it's
          // invoiced. Kept on a one-time fee's row, and ignored.
          interval: z.enum(['monthly', 'quarterly', 'annual']),
          billingTiming: billingTimingSchema,
          // Renewals: how many periods it runs for; empty for no end.
          periods: z.string(),
          ...supplyDateFields,
          amount: z.string().refine((value) => parseAmount(value) > 0, {
            message: t`Enter an amount, such as 1000 or 1000.00.`,
          }),
          quantity: z.string().refine(isFeeQuantity, {
            message: t`A whole number from 1 to ${MAX_FEE_QUANTITY}.`,
          }),
          pricingUnit: z
            .string()
            .trim()
            .max(64, t`Keep the unit short, such as port or kW.`),
          sku: z
            .string()
            .trim()
            .max(64, t`Keep the SKU to 64 characters.`)
            .regex(
              /^([A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?)?$/,
              t`Letters, numbers, dots, dashes and underscores, such as DC-CAB-01.`
            ),
          // Stripe's tax code for what the fee sells; empty for the
          // account's default. Not taxable leaves it out.
          taxCode: z
            .string()
            .trim()
            .max(MAX_TAX_CODE, t`Keep the tax code to ${MAX_TAX_CODE} characters.`)
            .regex(
              TAX_CODE_PATTERN,
              t`Letters, numbers, dots, dashes and underscores, such as txcd_20030000.`
            ),
          notTaxable: z.boolean(),
          serviceRef: z.string(),
          existingPricing: z.string().optional(),
        })
      ),
      usage: z.array(usageRowSchema),
      listFees: z.array(listFeeRowSchema),
      startsAt: z.date().optional(),
      // A new contract's billing day: its start day, or the account's
      // invoice day or a day of its own, with a prorated first period.
      billingDay: z.enum(['StartDate', 'InvoiceDay', 'DayOfMonth']),
      // The day of the month, "1" to "28", for DayOfMonth; empty otherwise.
      billingDayOfMonth: z.string(),
    })
    .superRefine((values, ctx) => {
      const issue = (path: (string | number)[], message: string) =>
        ctx.addIssue({ code: 'custom', path, message });

      if (!allowOneTime) {
        values.fees.forEach((fee, index) => {
          if (fee.chargeType === 'OneTime') {
            issue(
              ['fees', index, 'chargeType'],
              t`The offer has started, so a one-time fee would be charged again.`
            );
          }
        });
      }
      values.fees.forEach((fee, index) => {
        if (fee.chargeType === 'Recurring' && !isPeriods(fee.periods)) {
          issue(['fees', index, 'periods'], t`1 to ${MAX_FEE_PERIODS}, or blank for no end.`);
        }
      });
      values.listFees.forEach((row, index) => {
        if (row.selected && !isPeriods(row.periods)) {
          issue(['listFees', index, 'periods'], t`1 to ${MAX_FEE_PERIODS}, or blank.`);
        }
      });
      // A supply date's own dates, as billing checks them. Only one-time
      // rows offer one; a list fee's row is only ticked with it there.
      const checkSupplyDate = (
        path: ['fees' | 'listFees', number],
        row: { setPeriod: boolean; periodStart: string; periodEnd: string }
      ) => {
        if (!row.setPeriod) return;
        for (const problem of servicePeriodShapeProblems({
          start: row.periodStart,
          end: row.periodEnd,
        })) {
          issue(
            [...path, problem.field === 'start' ? 'periodStart' : 'periodEnd'],
            servicePeriodProblemText(problem)
          );
        }
      };
      values.fees.forEach((fee, index) => {
        if (fee.chargeType === 'OneTime') checkSupplyDate(['fees', index], fee);
      });
      values.listFees.forEach((row, index) => {
        if (row.selected) checkSupplyDate(['listFees', index], row);
      });
      const listFees = values.listFees.filter((row) => row.selected);
      const feeCount = values.fees.length + listFees.length;
      // A contract must bill something: a fee, or usage. Billing only needs
      // the Offer to have a pricing, and one billing only usage is fine.
      const billsUsage = values.usage.some((row) => row.selected);
      if (feeCount === 0 && !billsUsage) {
        issue(['fees'], t`Add a fee, or tick something on the price list.`);
      } else if (feeCount > MAX_CONTRACT_FEES) {
        issue(
          ['fees'],
          t`An offer can have at most ${MAX_CONTRACT_FEES} fees, counting those from the price list.`
        );
      }
      values.listFees.forEach((row, index) => {
        if (!row.selected) return;
        if (!isFeeQuantity(row.quantity.trim())) {
          issue(['listFees', index, 'quantity'], t`1 to ${MAX_FEE_QUANTITY}.`);
        }
        const discount = row.discount.trim();
        if (discount && !DISCOUNT_PATTERN.test(discount)) {
          issue(['listFees', index, 'discount'], t`0 to 100.`);
        }
        if (row.amount.trim() && !(parseAmount(row.amount) > 0)) {
          issue(['listFees', index, 'amount'], t`An amount, such as 250.00.`);
        } else if (!row.amount.trim() && pricedPerContract.has(row.name)) {
          issue(
            ['listFees', index, 'amount'],
            t`Priced per offer: enter the customer's amount from the order form.`
          );
        }
      });
      values.usage.forEach((row, index) => {
        if (!row.selected) return;
        const discount = row.discount.trim();
        if (discount && !DISCOUNT_PATTERN.test(discount)) {
          issue(['usage', index, 'discount'], t`0 to 100.`);
        }
        row.amounts.forEach((amount, slot) => {
          if (amount.trim() && !RATE_AMOUNT_PATTERN.test(amount.trim())) {
            issue(['usage', index, 'amounts', slot], t`A rate, such as 0.000012.`);
          }
        });
      });

      if (
        values.billingDay === 'DayOfMonth' &&
        !isBillingDayOfMonth(Number.parseInt(values.billingDayOfMonth, 10))
      ) {
        issue(['billingDayOfMonth'], t`Pick the day of the month it bills on.`);
      }

      if (!needsStart) return;
      if (!values.startsAt) {
        if (!isDraft()) issue(['startsAt'], t`Pick a start date.`);
        return;
      }
      const startsAt = contractStartFromDate(values.startsAt);
      const problem = contractStartProblem(startsAt, now);
      if (problem) {
        issue(
          ['startsAt'],
          problem === 'past'
            ? t`An offer can start at most ${MAX_CONTRACT_BACKDATE_DAYS} days ago.`
            : t`An offer can start at most ${MAX_CONTRACT_LEAD_DAYS} days ahead.`
        );
        return;
      }
      // A fee with renewals whose last period would have ended by now, for
      // a start that has passed: billing refuses the contract, since none
      // of the fee is left to charge.
      const billedOnDay = contractInvoiceDay(
        {
          billingDay: values.billingDay,
          billingDayOfMonth: Number.parseInt(values.billingDayOfMonth, 10),
        },
        { invoiceDayOfMonth: feeEnds.invoiceDay }
      );
      const checkFeeEnd = (
        path: ['fees' | 'listFees', number],
        interval: FeeInterval | undefined,
        periods: string
      ) => {
        const ended = feeEndedBefore(
          startsAt,
          { interval, periods: parsePeriods(periods) },
          now,
          billedOnDay
        );
        if (!ended) return;
        const date = formatUtcDay(ended.toISOString());
        issue(
          [...path, 'periods'],
          t`From this start date, the fee's last period ends on ${date}, before the offer is set. Start the offer later, or clear its renewals.`
        );
      };
      values.fees.forEach((fee, index) => {
        if (fee.chargeType === 'Recurring') checkFeeEnd(['fees', index], fee.interval, fee.periods);
      });
      values.listFees.forEach((row, index) => {
        const interval = feeEnds.listFeeIntervals?.get(row.name);
        if (row.selected && interval) checkFeeEnd(['listFees', index], interval, row.periods);
      });
    });

export type ContractFormValues = z.infer<ReturnType<typeof buildContractSchema>>;
export type ContractFeeRow = ContractFormValues['fees'][number];
export type UsageRowValues = ContractFormValues['usage'][number];
export type ListFeeRowValues = ContractFormValues['listFees'][number];

/** The form's usage row for one of the lib's: list rates left empty. */
export const toUsageRowValues = (row: UsageRow): UsageRowValues => ({
  metric: row.metric,
  selected: row.selected,
  pricingName: row.pricingName,
  discount: row.discount,
  amounts: row.custom ? row.amounts : row.amounts.map(() => ''),
  currentPricing: row.currentPricing,
});

/** The lib's usage row for one of the form's: empty amounts at list rates. */
export const fromUsageRowValues = (row: UsageRowValues, listAmounts: string[]): UsageRow => ({
  ...row,
  custom: row.amounts.some((amount) => amount.trim() !== ''),
  amounts: listAmounts.map((list, slot) => row.amounts[slot]?.trim() || list),
});

/** The form's list fee row for one of the lib's: the list amount left empty. */
export const toListFeeRowValues = (row: ListFeeRow): ListFeeRowValues => ({
  name: row.name,
  selected: row.selected,
  quantity: row.quantity,
  discount: row.discount,
  amount: row.custom ? row.amount : '',
  billingTiming: row.billingTiming,
  periods: row.periods,
  setPeriod: row.setPeriod,
  periodStart: row.periodStart,
  periodEnd: row.periodEnd,
  currentPricing: row.currentPricing,
});

/** The lib's list fee row for one of the form's. */
export const fromListFeeRowValues = (row: ListFeeRowValues): ListFeeRow => ({
  ...row,
  custom: row.amount.trim() !== '',
});

/**
 * Whether a fee row still charges exactly what an existing pricing does. A
 * recurring fee's interval is the pricing's; its timing isn't, it's on the
 * Offer's reference.
 */
export const sameFeePricing = (row: ContractFeeRow, fee: ContractFee) =>
  row.label.trim() === fee.label &&
  row.chargeType === fee.chargeType &&
  (row.chargeType === 'OneTime' || row.interval === (fee.interval ?? 'monthly')) &&
  parseAmount(row.amount) === fee.amount &&
  row.pricingUnit.trim() === (fee.pricingUnit ?? '') &&
  row.sku.trim() === (fee.sku ?? '') &&
  sameTax(rowTax(row), fee.tax) &&
  (row.serviceRef === NO_SERVICE ? '' : row.serviceRef) === (fee.serviceRef ?? '');

/** RFC 3339 at second precision, as Kubernetes writes times. */
export const toRfc3339 = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
