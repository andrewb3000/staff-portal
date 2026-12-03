import { MAX_BILLING_DAY_OF_MONTH } from '../../lib/contract';
import type { ContractFormValues } from './schema';
import { Form } from '@datum-cloud/datum-ui/form';
import { t } from '@lingui/core/macro';
import { SelectOrdinal, Trans } from '@lingui/react/macro';

type BillingDay = ContractFormValues['billingDay'];

/** The days a contract can bill on with DayOfMonth: the 1st to the 28th. */
const DAYS_OF_MONTH = Array.from({ length: MAX_BILLING_DAY_OF_MONTH }, (_, index) => index + 1);

/** A day of the month as an ordinal: 1st, 2nd, 18th. */
function Day({ day }: { day: number }) {
  return <SelectOrdinal value={day} one="#st" two="#nd" few="#rd" other="#th" />;
}

/**
 * What each invoice covers, for the billing day chosen. `startDay` is the
 * picked start date's day of the month, once there is one, and
 * `dayOfMonth` the day picked for DayOfMonth, once there is one.
 */
export function BillingDayHint({
  billingDay,
  startDay,
  invoiceDay,
  dayOfMonth,
}: {
  billingDay: BillingDay | undefined;
  startDay: number | undefined;
  invoiceDay: number;
  dayOfMonth?: number;
}) {
  if (billingDay === 'DayOfMonth' && !dayOfMonth) {
    return (
      <Trans>
        Pick the day. The first invoice covers the start date to that day, then every invoice covers
        a whole month.
      </Trans>
    );
  }
  // The set day it bills on: the account's invoice day, or its own.
  const setDay =
    billingDay === 'InvoiceDay' ? invoiceDay : billingDay === 'DayOfMonth' ? dayOfMonth : undefined;
  if (setDay) {
    return startDay ? (
      <Trans>
        The first invoice covers the <Day day={startDay} /> to the <Day day={setDay} />. After that,
        every invoice covers a whole month, the <Day day={setDay} /> to the <Day day={setDay} />.
      </Trans>
    ) : (
      <Trans>
        The first invoice covers the start date to the <Day day={setDay} />. After that, every
        invoice covers a whole month, the <Day day={setDay} /> to the <Day day={setDay} />.
      </Trans>
    );
  }
  if (!startDay) {
    return <Trans>Every invoice covers a whole month from the start date.</Trans>;
  }
  return startDay > 28 ? (
    <Trans>
      Every invoice covers a whole month, the <Day day={startDay} /> to the <Day day={startDay} />,
      or the month&apos;s last day when it&apos;s shorter.
    </Trans>
  ) : (
    <Trans>
      Every invoice covers a whole month, the <Day day={startDay} /> to the <Day day={startDay} />.
    </Trans>
  );
}

/**
 * The day of the month a new contract bills on: its start date's, with
 * every invoice a whole month, or the account's invoice day or another day
 * picked here, with the first month prorated.
 */
export function BillingDayField({ invoiceDay }: { invoiceDay: number }) {
  const picked = Form.useWatch('startsAt') as Date | undefined;
  const billingDay = Form.useWatch('billingDay') as BillingDay | undefined;
  const dayOfMonth = Number.parseInt((Form.useWatch('billingDayOfMonth') as string) ?? '', 10);
  // The picker works in the browser's zone: its day is the day picked.
  const startDay = picked ? picked.getDate() : undefined;

  return (
    <>
      <Form.Field
        name="billingDay"
        label={t`Bills on`}
        description={
          <>
            <BillingDayHint
              billingDay={billingDay}
              startDay={startDay}
              invoiceDay={invoiceDay}
              dayOfMonth={Number.isNaN(dayOfMonth) ? undefined : dayOfMonth}
            />{' '}
            <Trans>Can&apos;t be changed once the contract is saved.</Trans>
          </>
        }>
        <Form.Select>
          <Form.SelectItem value="StartDate">
            {startDay ? (
              <Trans>
                The <Day day={startDay} /> of each month (the start date)
              </Trans>
            ) : (
              <Trans>The start date&apos;s day each month</Trans>
            )}
          </Form.SelectItem>
          <Form.SelectItem value="InvoiceDay">
            <Trans>
              The <Day day={invoiceDay} /> of each month, with the first month prorated
            </Trans>
          </Form.SelectItem>
          <Form.SelectItem value="DayOfMonth">
            <Trans>Another day of the month</Trans>
          </Form.SelectItem>
        </Form.Select>
      </Form.Field>
      {billingDay === 'DayOfMonth' ? (
        <Form.Field name="billingDayOfMonth" label={t`Day of the month`} required>
          <Form.Select placeholder={t`Pick a day`}>
            {DAYS_OF_MONTH.map((day) => (
              <Form.SelectItem key={day} value={String(day)}>
                <Trans>
                  The <Day day={day} /> of each month
                </Trans>
              </Form.SelectItem>
            ))}
          </Form.Select>
        </Form.Field>
      ) : null}
    </>
  );
}
