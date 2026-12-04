import type { RateSlotLabel } from '../../lib/contract-usage';
import type { UsageRateRow, UsageRateSummary } from '../../lib/contract-view';
import { rateSlotText } from '../contract-fee-text';
import { CardMessage, TableRowsSkeleton } from './card-parts';
import { BadgeState } from '@/components/badge';
import {
  EMBEDDED_TABLE_CELL_CLASS,
  EMBEDDED_TABLE_HEADER_CELL_CLASS,
  LIST_TABLE_ROW_CLASS,
  TABLE_CARD_FRAME_CLASS,
  TableCard,
} from '@/features/milo';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';

/** Usage rates shown before the rest are a click away. */
const RATES_SHOWN = 10;

/** The table's columns: meter, service, unit, customer rate, list rate, difference. */
const COLUMNS = 6;

// One line per meter: nothing in a row wraps, and the table scrolls sideways
// before it would.
const CELL_CLASS = cn(EMBEDDED_TABLE_CELL_CLASS, 'h-9 whitespace-nowrap');
const HEADER_CELL_CLASS = cn(EMBEDDED_TABLE_HEADER_CELL_CLASS, 'whitespace-nowrap');

const usd = (amount: string) => `$${amount}`;

/** A price's rates as one figure: "$0.036", or the range of several, "$0–$0.10". */
const rateRange = (summary: UsageRateSummary) =>
  Number(summary.low) === Number(summary.high)
    ? usd(summary.low)
    : `${usd(summary.low)}–${usd(summary.high)}`;

/**
 * A price's rates on one line: the figure, and for a price with several
 * rates how many there are, which the row opens to list.
 */
function RateSummary({
  summary,
  strong = false,
}: {
  summary?: UsageRateSummary;
  strong?: boolean;
}) {
  if (!summary) {
    return (
      <Text as="span" size="xs" textColor="muted">
        —
      </Text>
    );
  }
  const count = summary.lines.length;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <Text
        as="span"
        size="xs"
        weight={strong ? 'medium' : undefined}
        textColor={strong ? undefined : 'muted'}
        className="tabular-nums">
        {rateRange(summary)}
      </Text>
      {count > 1 ? (
        <Text as="span" size="xs" textColor="muted">
          {summary.tiered
            ? plural(count, { one: '# tier', other: '# tiers' })
            : plural(count, { one: '# rate', other: '# rates' })}
        </Text>
      ) : null}
    </span>
  );
}

/** A tier's bound as a quantity of the meter's unit: "10,000 GB". */
const bound = (value: string, unit: string | undefined) => {
  const amount = Number(value);
  const text = Number.isFinite(amount)
    ? amount.toLocaleString(i18n.locale || 'en-US', { maximumFractionDigits: 20 })
    : value;
  return unit ? `${text} ${unit}` : text;
};

/** A rate's label with its tier's bound written out for reading. */
const readableLabel = (label: RateSlotLabel, unit: string | undefined): RateSlotLabel => {
  const { band } = label;
  if (!band || band === 'all') return label;
  return {
    ...label,
    band: 'upTo' in band ? { upTo: bound(band.upTo, unit) } : { over: bound(band.over, unit) },
  };
};

/** Every rate of a price, one per line: the usage it prices and what a unit costs. */
function RateLines({
  title,
  summary,
  unit,
}: {
  title: ReactNode;
  summary?: UsageRateSummary;
  unit?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="span" size="xs" textColor="muted">
        {title}
      </Text>
      {summary ? (
        <ul className="flex flex-col gap-0.5">
          {summary.lines.map((line, index) => (
            <li key={index} className="flex items-baseline justify-between gap-4">
              <Text as="span" size="xs">
                {rateSlotText(readableLabel(line.label, unit))}
              </Text>
              <Text as="span" size="xs" className="tabular-nums">
                {usd(line.amount)}
              </Text>
            </li>
          ))}
        </ul>
      ) : (
        <Text as="span" size="xs" textColor="muted">
          <Trans>Not on the price list any more</Trans>
        </Text>
      )}
    </div>
  );
}

/** How the customer's rate differs from list: their own rate, a discount, or neither. */
function Difference({ rate }: { rate: UsageRateRow }) {
  const { discount, belowList } = rate;
  if (rate.ownRate) {
    const percent = belowList === undefined ? 0 : Math.abs(belowList);
    return (
      <span className="inline-flex items-center gap-2">
        <BadgeState state="info" message={t`Own rate`} />
        {belowList !== undefined && belowList !== 0 ? (
          <Text as="span" size="xs" textColor="muted">
            {belowList > 0 ? (
              <Trans>{percent}% below list</Trans>
            ) : (
              <Trans>{percent}% above list</Trans>
            )}
          </Text>
        ) : discount > 0 ? (
          <Text as="span" size="xs" textColor="muted">
            <Trans>{discount}% off</Trans>
          </Text>
        ) : null}
      </span>
    );
  }
  return discount > 0 ? (
    <Text as="span" size="xs">
      <Trans>{discount}% off</Trans>
    </Text>
  ) : (
    <Text as="span" size="xs" textColor="muted">
      <Trans>List price</Trans>
    </Text>
  );
}

function UsageRate({
  rate,
  serviceName,
}: {
  rate: UsageRateRow;
  serviceName: (serviceRef: string) => string | undefined;
}) {
  const [open, setOpen] = useState(false);
  // A price with tiers, or a rate per dimension value, opens to list them.
  const expandable = (rate.rate?.lines.length ?? 0) > 1 || (rate.listRate?.lines.length ?? 0) > 1;
  const service = rate.serviceRef ? (serviceName(rate.serviceRef) ?? rate.serviceRef) : undefined;
  const meter = rate.label;
  return (
    <>
      <tr className={LIST_TABLE_ROW_CLASS}>
        <td className={CELL_CLASS}>
          <span className="flex items-center gap-1.5">
            {expandable ? (
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground -ml-1 flex size-5 shrink-0 items-center justify-center rounded"
                aria-expanded={open}
                aria-label={open ? t`Hide the rates for ${meter}` : t`Show the rates for ${meter}`}
                onClick={() => setOpen((value) => !value)}>
                <Icon icon={open ? ChevronDown : ChevronRight} size={14} />
              </button>
            ) : (
              <span className="-ml-1 size-5 shrink-0" aria-hidden />
            )}
            <Text as="span" size="xs" weight="medium" title={rate.name}>
              {rate.label}
            </Text>
          </span>
        </td>
        <td className={CELL_CLASS}>
          <Text as="span" size="xs" textColor="muted">
            {service ?? '—'}
          </Text>
        </td>
        <td className={CELL_CLASS}>
          <Text as="span" size="xs" textColor="muted">
            {rate.unit ?? '—'}
          </Text>
        </td>
        <td className={cn(CELL_CLASS, 'text-right')}>
          <RateSummary summary={rate.rate} strong />
        </td>
        <td className={cn(CELL_CLASS, 'text-right')}>
          <RateSummary summary={rate.listRate} />
        </td>
        <td className={CELL_CLASS}>
          <Difference rate={rate} />
        </td>
      </tr>
      {open ? (
        <tr>
          <td
            colSpan={COLUMNS}
            className="border-table-line dark:border-border bg-muted/30 border-b px-4 py-3">
            <div className="grid max-w-2xl grid-cols-1 gap-x-10 gap-y-3 pl-5 @xl/main:grid-cols-2">
              <RateLines
                title={<Trans>Customer rate</Trans>}
                summary={rate.rate}
                unit={rate.unit}
              />
              <RateLines
                title={<Trans>List rate</Trans>}
                summary={rate.listRate}
                unit={rate.unit}
              />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * What the contract bills usage at, as a table with a row per meter: its
 * service and unit, the customer's rate (after any discount) beside the list
 * rate, and how the two differ. The customer's own rates come first. A price
 * with tiers shows its range, and opens to list each one. Shown only for a
 * contract that bills usage.
 */
export function ContractUsageRatesCard({
  rates,
  isLoading,
  serviceName,
}: {
  /** The contract's usage rates, the customer's own first. */
  rates: UsageRateRow[];
  isLoading: boolean;
  /** A service's display name, for the meters that belong to one. */
  serviceName: (serviceRef: string) => string | undefined;
}) {
  const [all, setAll] = useState(false);
  const own = rates.filter((rate) => rate.ownRate).length;
  // Every one of the customer's own rates shows, however many there are.
  const preview = Math.max(RATES_SHOWN, own);
  const shown = all ? rates : rates.slice(0, preview);
  const hidden = rates.length - preview;
  const count = rates.length;
  const meters = <Plural value={count} one="# meter" other="# meters" />;
  const ownRates = (
    <Plural
      value={own}
      one="# at the customer's own rate, the rest at list"
      other="# at the customer's own rates, the rest at list"
    />
  );
  return (
    <TableCard
      framed={false}
      contentClassName="flex flex-col gap-3"
      title={<Trans>Usage rates</Trans>}
      description={
        isLoading || count === 0 ? (
          <Trans>Usage is billed in arrears, on top of the services.</Trans>
        ) : own > 0 ? (
          <Trans>
            {meters}, billed in arrears on top of the services · {ownRates} · rates per unit, after
            any discount
          </Trans>
        ) : (
          <Trans>
            {meters}, billed in arrears on top of the services · all at list · rates per unit, after
            any discount
          </Trans>
        )
      }>
      {isLoading ? (
        <div className={TABLE_CARD_FRAME_CLASS}>
          <TableRowsSkeleton />
        </div>
      ) : count === 0 ? (
        <CardMessage className="py-0">
          <Trans>Couldn&apos;t read the usage rates from the offer.</Trans>
        </CardMessage>
      ) : (
        <>
          <div className={cn(TABLE_CARD_FRAME_CLASS, 'overflow-x-auto')}>
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-left')}>
                    <Trans>Meter</Trans>
                  </th>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-left')}>
                    <Trans>Category</Trans>
                  </th>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-left')}>
                    <Trans>Unit</Trans>
                  </th>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-right')}>
                    <Trans>Customer rate</Trans>
                  </th>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-right')}>
                    <Trans>List rate</Trans>
                  </th>
                  <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-left')}>
                    <Trans>Difference</Trans>
                  </th>
                </tr>
              </thead>
              <tbody className="[&_tr:last-child>td]:border-b-0">
                {shown.map((rate) => (
                  <UsageRate key={rate.name} rate={rate} serviceName={serviceName} />
                ))}
              </tbody>
            </table>
          </div>
          {hidden > 0 ? (
            <div>
              <button
                type="button"
                className="text-foreground flex items-center gap-1 text-sm underline underline-offset-2"
                aria-expanded={all}
                onClick={() => setAll((value) => !value)}>
                {all ? (
                  <Trans>Show fewer</Trans>
                ) : (
                  <Plural value={hidden} one="Show # more meter" other="Show # more meters" />
                )}
                <Icon icon={all ? ChevronUp : ChevronDown} size={14} />
              </button>
            </div>
          ) : null}
        </>
      )}
    </TableCard>
  );
}
