import {
  CONTRACT_CURRENCY,
  contractBillingDay,
  discountedFeeTotal,
  type ContractState,
} from '../../lib/contract';
import {
  isOpenServiceLine,
  type ServiceGroup,
  type ServiceLine,
  type ServiceLineStatus,
} from '../../lib/contract-services';
import type { RateSlotLabel } from '../../lib/contract-usage';
import type { ContractView, UsageRateRow, UsageRateSummary } from '../../lib/contract-view';
import { formatMoney } from '../../utils';
import {
  feeIntervalLabel,
  feePerText,
  feeTimingLabel,
  rateSlotText,
  recurringPerTexts,
} from '../contract-fee-text';
import { InlineDate } from './card-parts';
import { BadgeState } from '@/components/badge';
import { EmptyState } from '@/components/empty-state';
import {
  EMBEDDED_TABLE_CELL_CLASS,
  EMBEDDED_TABLE_HEADER_CELL_CLASS,
  LIST_TABLE_HEADER_ROW_CLASS,
  LIST_TABLE_ROW_CLASS,
  TABLE_CARD_FRAME_CLASS,
  TableCard,
} from '@/features/milo';
import { Alert, AlertDescription, AlertTitle } from '@datum-cloud/datum-ui/alert';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Tabs, TabsList, TabsTrigger } from '@datum-cloud/datum-ui/tabs';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import { CalendarClock, ChevronDown, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';

type LineFilter = 'all' | 'active' | 'ended';

/**
 * Two-line rows, about 46px, in the Invoices and Charges tables' cell style
 * with the side padding a step tighter (12px, not 16px): that's what lets
 * all eight columns show without scrolling sideways on a 1440px window with
 * the rail open.
 */
const CELL_CLASS = cn(EMBEDDED_TABLE_CELL_CLASS, 'h-[46px] px-3 py-1.5 align-middle');
const HEADER_CELL_CLASS = cn(EMBEDDED_TABLE_HEADER_CELL_CLASS, 'px-3 text-left whitespace-nowrap');

/**
 * The columns, in order, with their widths. The table is fixed-layout, so
 * these are its narrowest: below their total it scrolls sideways, and any
 * room past it is shared out in the same proportions.
 */
const COLUMN_WIDTHS = {
  item: 238,
  sku: 124,
  quantity: 100,
  unitPrice: 150,
  amount: 120,
  billed: 130,
  status: 122,
  since: 110,
} as const;
const COLUMNS = Object.values(COLUMN_WIDTHS);
/** The narrowest the table gets before it scrolls sideways: 1094px. */
const TABLE_MIN_WIDTH = COLUMNS.reduce((total, width) => total + width, 0);

const money = (amount: number) => formatMoney(amount, CONTRACT_CURRENCY);
const usd = (amount: string) => `$${amount}`;

/** A day without its year, for a badge or a short note: "Dec 12" (UTC). */
const shortDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** A date as plain text: "Dec 12, 2026" (UTC). */
const plainDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** A billing date, in UTC like every billing date. */
const billingDay = (date: Date): ReactNode => (
  <InlineDate date={date.toISOString()} variant="absolute" format="MMM d, yyyy" timezone="UTC" />
);

/** A cell's two lines: the value, and a muted note under it. Neither wraps. */
function TwoLines({
  primary,
  secondary,
  muted = false,
  align = 'left',
  strong = false,
  title,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  /** Greys the first line too, for a line that has ended. */
  muted?: boolean;
  align?: 'left' | 'right';
  strong?: boolean;
  title?: string;
}) {
  return (
    <div
      className={cn('flex min-w-0 flex-col', align === 'right' && 'items-end text-right')}
      title={title}>
      <Text
        size="xs"
        weight={strong ? 'medium' : undefined}
        textColor={muted ? 'muted' : undefined}
        className="max-w-full truncate">
        {primary}
      </Text>
      {secondary ? (
        <Text size="xs" textColor="muted" className="max-w-full truncate">
          {secondary}
        </Text>
      ) : null}
    </div>
  );
}

const Muted = ({ children }: { children: ReactNode }) => (
  <Text size="xs" textColor="muted">
    {children}
  </Text>
);

/** A price's rates as one figure: "$0.036", or the range of several, "$0–$0.10". */
const rateRange = (summary: UsageRateSummary) =>
  Number(summary.low) === Number(summary.high)
    ? usd(summary.low)
    : `${usd(summary.low)}–${usd(summary.high)}`;

/** A usage rate per unit, as its row's unit price: "$0.036 / hr". */
const rateText = (usage: UsageRateRow) =>
  usage.rate ? [rateRange(usage.rate), usage.unit].filter(Boolean).join(' / ') : '—';

/** How a usage rate stands against list, under it: its tiers, its own rate or its discount. */
const rateNote = (usage: UsageRateRow): string => {
  const count = usage.rate?.lines.length ?? 0;
  const { discount } = usage;
  const list = usage.listRate ? rateRange(usage.listRate) : undefined;
  const parts = [
    count > 1
      ? usage.rate?.tiered
        ? plural(count, { one: '# tier', other: '# tiers' })
        : plural(count, { one: '# rate', other: '# rates' })
      : null,
    usage.ownRate ? (list ? t`own rate, list ${list}` : t`own rate`) : null,
    discount > 0
      ? list && !usage.ownRate
        ? t`${discount}% off ${list}`
        : t`${discount}% off`
      : null,
    !usage.ownRate && discount === 0 ? t`list price` : null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(' · ');
};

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

/** Every rate of a usage price, one per line: the usage it prices and what a unit costs. */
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
      <Muted>{title}</Muted>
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
        <Muted>
          <Trans>Not on the price list any more</Trans>
        </Muted>
      )}
    </div>
  );
}

const STATUS_BADGE: Record<ServiceLineStatus, string> = {
  active: 'active',
  starting: 'warning',
  ended: 'pending',
  billed: 'info',
};

/** What a fee charged before a change, for the mark's hover: "$2,400.00 per month". */
const previousPrice = (line: ServiceLine): string | undefined => {
  const { previousFee, previousUsage } = line.change ?? {};
  if (previousFee) return `${money(discountedFeeTotal(previousFee))} ${feePerText(previousFee)}`;
  return previousUsage ? rateText(previousUsage) : undefined;
};

/**
 * Where a line stands, with a note under it for what's coming: the mark of
 * a change of fees (a new price, new terms, or its end), or the date a line
 * with an end stops, or when an ended one did.
 */
function LineStatus({ line }: { line: ServiceLine }) {
  const { status, statusAt, change, endsAt } = line;
  const starts = statusAt ? shortDay(statusAt) : '';
  const label =
    status === 'starting'
      ? starts
        ? t`Starting ${starts}`
        : t`Starting`
      : status === 'ended'
        ? t`Ended`
        : status === 'billed'
          ? t`Billed`
          : t`Active`;
  const on = change ? shortDay(change.at) : '';
  const from = change ? plainDay(change.at) : '';
  const until = endsAt ? plainDay(endsAt) : '';
  const was = previousPrice(line);
  const note: { text: ReactNode; title?: string; warn?: boolean } | undefined = change
    ? {
        warn: true,
        title:
          change.kind === 'ends'
            ? t`Not on the offer from ${from}`
            : was
              ? t`From ${from}. Before: ${was}`
              : t`From ${from}`,
        text:
          change.kind === 'price' ? (
            <Trans>new price {on}</Trans>
          ) : change.kind === 'terms' ? (
            <Trans>new terms {on}</Trans>
          ) : (
            <Trans>ends {on}</Trans>
          ),
      }
    : status === 'ended' && statusAt
      ? { text: plainDay(statusAt) }
      : isOpenServiceLine(line) && endsAt
        ? { text: <Trans>ends {until}</Trans> }
        : undefined;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <BadgeState state={STATUS_BADGE[status]} message={label} />
      {note ? (
        <Text
          size="xs"
          textColor={note.warn ? undefined : 'muted'}
          className={cn('max-w-full truncate', note.warn && 'text-warning font-medium')}
          title={note.title}>
          {note.text}
        </Text>
      ) : null}
    </div>
  );
}

/** How a fee is taxed, when its pricing says: its tax code, or that it isn't taxable. */
function FeeTax({ tax }: { tax: NonNullable<ServiceLine['fee']>['tax'] }) {
  if (tax?.taxable === false) return <Trans>Not taxable</Trans>;
  const code = tax?.code;
  if (!code) return null;
  return (
    <Trans>
      Tax <span className="font-mono">{code}</span>
    </Trans>
  );
}

function ServiceRow({ line }: { line: ServiceLine }) {
  const [open, setOpen] = useState(false);
  const { fee, usage, status } = line;
  const ended = status === 'ended';
  const since = line.since ? billingDay(line.since) : <Muted>—</Muted>;
  const sku = fee?.sku ?? usage?.sku;
  const skuCell = sku ? (
    <Text
      size="xs"
      textColor={ended ? 'muted' : undefined}
      className="block truncate font-mono"
      title={sku}>
      {sku}
    </Text>
  ) : (
    <Muted>—</Muted>
  );

  if (fee) {
    const hasTax = fee.tax?.taxable === false || Boolean(fee.tax?.code);
    const discount = fee.discount;
    const quantity = fee.pricingUnit ? `${fee.quantity} ${fee.pricingUnit}` : String(fee.quantity);
    return (
      <tr className={LIST_TABLE_ROW_CLASS}>
        <td className={CELL_CLASS}>
          <TwoLines
            strong
            muted={ended}
            title={fee.description ?? fee.label}
            primary={fee.label}
            secondary={hasTax ? <FeeTax tax={fee.tax} /> : undefined}
          />
        </td>
        <td className={CELL_CLASS}>{skuCell}</td>
        <td className={CELL_CLASS}>
          <TwoLines muted={ended} primary={<span className="tabular-nums">{quantity}</span>} />
        </td>
        <td className={CELL_CLASS}>
          <TwoLines
            muted={ended}
            primary={<span className="tabular-nums">{money(fee.amount)}</span>}
            secondary={discount ? <Trans>{discount}% off</Trans> : undefined}
          />
        </td>
        <td className={CELL_CLASS}>
          <TwoLines
            strong
            align="right"
            muted={ended}
            primary={<span className="tabular-nums">{money(line.amount ?? 0)}</span>}
            secondary={feePerText(fee)}
          />
        </td>
        <td className={CELL_CLASS}>
          <TwoLines muted={ended} primary={feeIntervalLabel(fee)} secondary={feeTimingLabel(fee)} />
        </td>
        <td className={CELL_CLASS}>
          <LineStatus line={line} />
        </td>
        <td className={CELL_CLASS}>
          <Text size="xs" textColor={ended ? 'muted' : undefined} className="whitespace-nowrap">
            {since}
          </Text>
        </td>
      </tr>
    );
  }

  if (!usage) return null;
  // A price with tiers, or a rate per dimension value, opens to list them.
  const expandable = (usage.rate?.lines.length ?? 0) > 1 || (usage.listRate?.lines.length ?? 0) > 1;
  const meter = usage.label;
  return (
    <>
      <tr className={LIST_TABLE_ROW_CLASS}>
        <td className={CELL_CLASS}>
          <span className="flex min-w-0 items-center gap-1">
            <Text
              size="xs"
              weight="medium"
              textColor={ended ? 'muted' : undefined}
              className="truncate"
              title={usage.name}>
              {usage.label}
            </Text>
            {expandable ? (
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded"
                aria-expanded={open}
                aria-label={open ? t`Hide the rates for ${meter}` : t`Show the rates for ${meter}`}
                onClick={() => setOpen((value) => !value)}>
                <Icon icon={open ? ChevronDown : ChevronRight} size={14} />
              </button>
            ) : null}
          </span>
        </td>
        <td className={CELL_CLASS}>{skuCell}</td>
        <td className={CELL_CLASS}>
          <Muted>
            <Trans>Metered</Trans>
          </Muted>
        </td>
        <td className={CELL_CLASS}>
          <TwoLines
            muted={ended}
            title={`${rateText(usage)} · ${rateNote(usage)}`}
            primary={<span className="tabular-nums">{rateText(usage)}</span>}
            secondary={rateNote(usage)}
          />
        </td>
        <td className={cn(CELL_CLASS, 'text-right')}>
          <Muted>
            <Trans>by usage</Trans>
          </Muted>
        </td>
        <td className={CELL_CLASS}>
          <TwoLines muted={ended} primary={t`Monthly`} secondary={t`in arrears`} />
        </td>
        <td className={CELL_CLASS}>
          <LineStatus line={line} />
        </td>
        <td className={CELL_CLASS}>
          <Text size="xs" textColor={ended ? 'muted' : undefined} className="whitespace-nowrap">
            {since}
          </Text>
        </td>
      </tr>
      {open ? (
        <tr>
          <td
            colSpan={COLUMNS.length}
            className="border-table-line dark:border-border bg-muted/30 border-b px-3 py-3">
            <div className="grid max-w-2xl grid-cols-1 gap-x-10 gap-y-3 @xl/main:grid-cols-2">
              <RateLines
                title={<Trans>Customer rate, per unit</Trans>}
                summary={usage.rate}
                unit={usage.unit}
              />
              <RateLines
                title={<Trans>List rate, per unit</Trans>}
                summary={usage.listRate}
                unit={usage.unit}
              />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** A service's header row: its name, and what its lines come to. */
function ServiceHeader({ group }: { group: ServiceGroup }) {
  const fees = group.lines.filter((line) => line.fee).length;
  const rates = group.lines.filter((line) => line.usage).length;
  const totals = recurringPerTexts({
    monthly: group.recurring.monthly > 0 ? money(group.recurring.monthly) : undefined,
    quarterly: group.recurring.quarterly > 0 ? money(group.recurring.quarterly) : undefined,
    annual: group.recurring.annual > 0 ? money(group.recurring.annual) : undefined,
  });
  const parts = [
    fees > 0 ? plural(fees, { one: '# fee', other: '# fees' }) : null,
    ...totals,
    rates > 0 ? plural(rates, { one: '# usage rate', other: '# usage rates' }) : null,
  ].filter((part): part is string => Boolean(part));
  return (
    <tr>
      <th
        scope="rowgroup"
        colSpan={COLUMNS.length}
        className="border-table-line dark:border-border bg-muted/40 h-9 border-b px-3 text-left font-normal">
        <span className="flex min-w-0 items-baseline gap-2">
          <Text as="span" size="xs" weight="medium" className="shrink-0">
            {group.name || <Trans>Not for a service</Trans>}
          </Text>
          <Text as="span" size="xs" textColor="muted" className="truncate tabular-nums">
            {parts.join(' · ')}
          </Text>
        </span>
      </th>
    </tr>
  );
}

/**
 * What the customer has, as a table grouped by service: each of the
 * contract's fees and each usage rate on a line of its own, with its SKU,
 * quantity, unit price, amount, how it's billed, where it stands and since
 * when. A usage rate has a rate per unit where a fee has an amount.
 *
 * A change of fees waiting for its date is a notice above the table. When
 * the fees before it are known (`changesKnown`), the lines it touches are
 * marked; otherwise the notice says the terms listed aren't in force yet.
 */
export function ContractServicesCard({
  groups,
  view,
  contract,
  invoiceDay,
  changesKnown,
}: {
  groups: ServiceGroup[];
  view: ContractView;
  contract: ContractState;
  /** Set when the contract bills on the account's invoice day. */
  invoiceDay?: number;
  /** Whether the fees before the latest change are known, so lines can be marked. */
  changesKnown: boolean;
}) {
  const [filter, setFilter] = useState<LineFilter>('all');
  const lines = groups.flatMap((group) => group.lines);
  const open = lines.filter(isOpenServiceLine).length;
  const closed = lines.length - open;
  // With nothing ended there's nothing to filter, so the control goes.
  const filtering = closed > 0;
  const applied = filtering ? filter : 'all';
  const shown = groups
    .map((group) => ({
      ...group,
      lines: group.lines.filter(
        (line) => applied === 'all' || (applied === 'active') === isOpenServiceLine(line)
      ),
    }))
    .filter((group) => group.lines.length > 0);

  const services = groups.filter((group) => group.serviceRef !== '').length;
  const fees = lines.filter((line) => line.fee).length;
  const rates = lines.filter((line) => line.usage).length;
  const counts = [
    services > 0 ? plural(services, { one: '# service', other: '# services' }) : null,
    plural(fees, { one: '# fee', other: '# fees' }),
    rates > 0 ? plural(rates, { one: '# usage rate', other: '# usage rates' }) : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
  const day = contractBillingDay(contract.startsAt, invoiceDay);
  const billsOn = invoiceDay
    ? t`bills on day ${day} of each month, the account's invoice day`
    : t`bills on day ${day} of each month`;
  const changeDay = billingDay(view.feesFrom);
  const changed = lines.filter(
    (line) => line.change || (line.status === 'starting' && contract.started)
  ).length;

  return (
    <TableCard
      framed={false}
      contentClassName="flex flex-col gap-3"
      title={<Trans>Services</Trans>}
      description={
        <Trans>
          {counts} · {billsOn} · amounts before tax
        </Trans>
      }
      action={
        filtering ? (
          <Tabs value={filter} onValueChange={(value) => setFilter(value as LineFilter)}>
            <TabsList aria-label={t`Filter lines`} className="h-7 gap-0.5 p-0.5">
              {(
                [
                  ['all', t`All`, lines.length],
                  ['active', t`Active`, open],
                  ['ended', t`Ended`, closed],
                ] as const
              ).map(([value, label, count]) => (
                <TabsTrigger key={value} value={value} className="h-6 gap-1 px-2 text-xs">
                  {label}
                  <span className="text-muted-foreground tabular-nums">{count}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : undefined
      }>
      {view.pending ? (
        <Alert variant="info">
          <Icon icon={CalendarClock} size={16} className="shrink-0" aria-hidden />
          <AlertTitle>
            {changesKnown ? (
              <Trans>The offer changes on {changeDay}</Trans>
            ) : (
              <Trans>The current terms take effect on {changeDay}</Trans>
            )}
          </AlertTitle>
          <AlertDescription>
            {changesKnown ? (
              <Plural
                value={changed}
                one="# line changes then, and is marked below. Until then the account is billed as it is today."
                other="# lines change then, and are marked below. Until then the account is billed as it is today."
                _0="Nothing below changes what's charged. Until then the account is billed as it is today."
              />
            ) : (
              <Trans>
                Until then the account is billed on the earlier version of the offer, which
                isn&apos;t shown here. Nothing below is billed yet.
              </Trans>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={cn(TABLE_CARD_FRAME_CLASS, 'overflow-x-auto')}>
        {lines.length === 0 ? (
          <EmptyState size="sm" title={<Trans>This offer has no fees or usage rates</Trans>} />
        ) : (
          <table
            className="w-full table-fixed text-xs [&>tbody:last-child>tr:last-child>td]:border-b-0"
            style={{ minWidth: TABLE_MIN_WIDTH }}>
            <colgroup>
              {COLUMNS.map((width, index) => (
                <col key={index} style={{ width }} />
              ))}
            </colgroup>
            <thead>
              <tr className={LIST_TABLE_HEADER_ROW_CLASS}>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Item</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>SKU</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Quantity</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Unit price</Trans>
                </th>
                <th scope="col" className={cn(HEADER_CELL_CLASS, 'text-right')}>
                  <Trans>Amount</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Billed</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Status</Trans>
                </th>
                <th scope="col" className={HEADER_CELL_CLASS}>
                  <Trans>Since</Trans>
                </th>
              </tr>
            </thead>
            {shown.map((group) => (
              <tbody key={group.serviceRef}>
                <ServiceHeader group={group} />
                {group.lines.map((line) => (
                  <ServiceRow key={line.key} line={line} />
                ))}
              </tbody>
            ))}
          </table>
        )}
      </div>
    </TableCard>
  );
}
