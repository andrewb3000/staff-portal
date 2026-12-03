import {
  CHARGE_PERIOD_MAX_YEARS_AHEAD,
  CHARGE_PERIOD_MAX_YEARS_BACK,
  CHARGE_PERIOD_MAX_YEARS_LONG,
  chargeAmounts,
  decimalText,
  MAX_CHARGE_DESCRIPTION,
  MAX_CHARGE_NOTE,
  MAX_CHARGE_PRICING_UNIT,
  MAX_DAYS_UNTIL_DUE,
  MAX_UNIT_PRICE_DECIMALS,
  MIN_DAYS_UNTIL_DUE,
  parseDaysUntilDue,
  parseHundredths,
  parseUnitPrice,
  priceText,
  servicePeriodProblems,
  type ChargeFormValues,
  type ServicePeriodProblem,
} from '../../lib/charges';
import { t } from '@lingui/core/macro';
import { z } from 'zod';

/**
 * The add charge form's schema: billing's rules for a charge, checked as
 * staff type, so most refusals never reach the webhook. Billing checks them
 * all again.
 */
export const buildChargeSchema = (now: Date) =>
  z
    .object({
      item: z.string(),
      description: z.string(),
      quantity: z.string(),
      unitAmount: z.string(),
      pricingUnit: z.string().default(''),
      // Optional, so their labels carry no required mark: empty is fine.
      taxCode: z.string().default(''),
      notTaxable: z.boolean(),
      discountPercent: z.string().default(''),
      setPeriod: z.boolean(),
      periodStart: z.string(),
      periodEnd: z.string(),
      note: z.string().default(''),
      invoice: z.enum(['NextInvoice', 'Now']),
      dueBy: z.enum(['terms', 'days']),
      daysUntilDue: z.string().default(''),
    })
    .superRefine((values, ctx) => {
      const issue = (path: keyof ChargeFormValues, message: string) =>
        ctx.addIssue({ code: 'custom', path: [path], message });

      if (!values.item.trim()) {
        issue('item', t`Pick a catalog item, or type a name for a custom one.`);
      }
      const description = values.description.trim();
      if (!description) {
        issue('description', t`Describe the charge, as the invoice will show it.`);
      } else if (description.length > MAX_CHARGE_DESCRIPTION) {
        issue('description', t`Keep it to ${MAX_CHARGE_DESCRIPTION} characters.`);
      }

      const quantity = parseHundredths(values.quantity);
      if (quantity === null || quantity <= 0n) {
        issue('quantity', t`More than 0, with up to two decimal places, such as 2 or 3.5.`);
      }
      const unitAmount = parseUnitPrice(values.unitAmount);
      if (!values.unitAmount.trim()) {
        issue('unitAmount', t`Enter a price per unit, such as 250.00.`);
      } else if (unitAmount === null) {
        issue(
          'unitAmount',
          t`A price of zero or more, with up to ${MAX_UNIT_PRICE_DECIMALS} decimal places, such as 26.480729.`
        );
      }
      if (values.pricingUnit.trim().length > MAX_CHARGE_PRICING_UNIT) {
        issue('pricingUnit', t`Keep the unit to ${MAX_CHARGE_PRICING_UNIT} characters.`);
      }
      const discount = values.discountPercent.trim();
      const pct = discount ? parseHundredths(discount) : 0n;
      if (discount && (pct === null || pct <= 0n || pct > 10000n)) {
        issue('discountPercent', t`More than 0 and up to 100, with up to two decimal places.`);
      }

      if (quantity !== null && quantity > 0n && unitAmount !== null) {
        const amounts = chargeAmounts(values.quantity, values.unitAmount, discount);
        if (!amounts.ok && amounts.problem === 'half-cent') {
          issue(
            'unitAmount',
            halfCentText(decimalText(values.quantity), priceText(values.unitAmount), amounts.exact)
          );
        } else if (!amounts.ok && amounts.problem === 'discount') {
          issue(
            'discountPercent',
            t`The discount isn't whole cents of the amount. Change the discount.`
          );
        }
      }

      if (
        values.invoice === 'Now' &&
        values.dueBy === 'days' &&
        parseDaysUntilDue(values.daysUntilDue) === null
      ) {
        issue(
          'daysUntilDue',
          t`A whole number of days, from ${MIN_DAYS_UNTIL_DUE} to ${MAX_DAYS_UNTIL_DUE}.`
        );
      }

      const note = values.note.trim();
      if (note.length > MAX_CHARGE_NOTE) {
        issue('note', t`Keep the note to ${MAX_CHARGE_NOTE} characters.`);
      } else if (values.notTaxable && !note) {
        issue('note', t`Say why the charge isn't taxable.`);
      }

      if (!values.setPeriod) return;
      for (const problem of servicePeriodProblems(
        { start: values.periodStart, end: values.periodEnd },
        now
      )) {
        issue(
          problem.field === 'start' ? 'periodStart' : 'periodEnd',
          servicePeriodProblemText(problem)
        );
      }
    });

/**
 * Why billing refuses a quantity and price whose product is exactly half a
 * cent, in its words: "3 × 1.835 comes to 5.505, exactly half a cent, …".
 */
export const halfCentText = (quantity: string, unitAmount: string, exact: string): string =>
  t`${quantity} × ${unitAmount} comes to ${exact}, exactly half a cent, which Stripe may round either way; change the quantity or the price.`;

/** What staff are told about a supply date billing would refuse. */
export const servicePeriodProblemText = (problem: ServicePeriodProblem): string => {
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
