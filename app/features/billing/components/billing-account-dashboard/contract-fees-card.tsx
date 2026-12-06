import {
  CONTRACT_CURRENCY,
  contractBillingDay,
  type ContractFee,
  type ContractState,
} from '../../lib/contract';
import {
  invoiceForBillingDate,
  isOpenFeeStatus,
  type ContractFeeRow,
  type ContractFeeStatus,
  type ContractView,
  type FeeBilling,
  type OfferVersionPeriod,
} from '../../lib/contract-view';
import { formatMoney, getStripeInvoiceNumber, type Invoice } from '../../utils';
import {
  feeIntervalLabel,
  feeMonthsText,
  feePerText,
  feeTimingLabel,
  recurringPerTexts,
  supplyDateText,
} from '../contract-fee-text';
import { InlineDate } from './card-parts';
import { BadgeState } from '@/components/badge';
import { EmptyState } from '@/components/empty-state';
import {
  EMBEDDED_TABLE_BODY_CLASS,
  EMBEDDED_TABLE_CELL_CLASS,
  EMBEDDED_TABLE_HEADER_CELL_CLASS,
  LIST_TABLE_HEADER_ROW_CLASS,
  LIST_TABLE_ROW_CLASS,
  ListColumnHeader,
  TABLE_CARD_FRAME_CLASS,
  TableCard,
} from '@/features/milo';
import { createColumnHelper, type ColumnDef } from '@/utils/table';
import { Alert, AlertDescription, AlertTitle } from '@datum-cloud/datum-ui/alert';
import { Button } from '@datum-cloud/datum-ui/button';
import { GroupedTable, type GroupedTableGroup } from '@datum-cloud/datum-ui/grouped-table';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Tabs, TabsList, TabsTrigger } from '@datum-cloud/datum-ui/tabs';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { i18n } from '@lingui/core';
import { t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import { CalendarClock, History } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';

type FeeFilter = 'all' | 'active' | 'ended';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Two-line rows, about 46px, in the Invoices and Charges tables' cell style.
 * The side padding is a step tighter than theirs (12px, not 16px): with
 * nine columns that's what lets Amount and Status show without scrolling
 * sideways on a 1440px window with the rail open.
 */
const FEE_CELL_CLASS = cn(EMBEDDED_TABLE_CELL_CLASS, 'h-[46px] px-3 py-1.5 align-middle');
const FEE_HEADER_CELL_CLASS = cn(EMBEDDED_TABLE_HEADER_CELL_CLASS, 'px-3');

/**
 * The columns' widths. The table is fixed-layout, so these are its narrowest:
 * they add up to FEES_TABLE_MIN_WIDTH, below which it scrolls sideways, and
 * any room past that is shared out in the same proportions.
 */
const COLUMN_WIDTH = {
  fee: 216,
  quantity: 88,
  price: 104,
  period: 140,
  lastBilled: 118,
  nextBill: 128,
  ends: 106,
  amount: 96,
  status: 104,
} as const;

/** The narrowest the table gets before it scrolls sideways: 1100px. */
const FEES_TABLE_MIN_WIDTH = Object.values(COLUMN_WIDTH).reduce((total, width) => total + width, 0);

/**
 * A fee as every version's table shows it: what it is, what it comes to and,
 * for the version billed now, where it stands.
 */
interface FeeLine {
  fee: ContractFee;
  /** What the fee charges, after its discount. */
  amount: number;
  /** The service the fee is for, by its display name. */
  serviceName?: string;
  status?: ContractFeeStatus;
}

/** A fee's row with what the table looks up for it. */
interface FeeTableRow extends ContractFeeRow {
  /** The service the fee is for, by its display name. */
  serviceName?: string;
  /** The invoice its last charge most likely went on. */
  lastInvoice?: Invoice;
}

const columnHelper = createColumnHelper<FeeTableRow>();
const lineHelper = createColumnHelper<FeeLine>();

/** A cell's two lines: the value, and a muted note under it. */
function TwoLines({
  primary,
  secondary,
  muted = false,
  align = 'left',
  strong = false,
  wrap = false,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  /** Greys the first line too, for a fee that has ended. */
  muted?: boolean;
  align?: 'left' | 'right';
  strong?: boolean;
  /** Lets the note run onto another line, not cut it short. */
  wrap?: boolean;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col', align === 'right' && 'items-end text-right')}>
      <Text
        size="xs"
        weight={strong ? 'medium' : undefined}
        textColor={muted ? 'muted' : undefined}
        className="max-w-full truncate">
        {primary}
      </Text>
      {secondary ? (
        <Text
          size="xs"
          textColor="muted"
          className={cn('max-w-full', wrap ? 'whitespace-normal' : 'truncate')}>
          {secondary}
        </Text>
      ) : null}
    </div>
  );
}

/** A billing date, in UTC like every billing date. */
const billingDay = (date: Date, format = 'MMM d, yyyy'): ReactNode => (
  <InlineDate date={date.toISOString()} variant="absolute" format={format} timezone="UTC" />
);

const money = (amount: number) => formatMoney(amount, CONTRACT_CURRENCY);

/** A date as plain text, for a title: "Feb 12, 2027" (UTC). */
const plainDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * The period a charge is for, first day to last. The schedule's periods end
 * on the day the next one starts, so the last day is the one before.
 */
function ChargePeriod({ period }: { period: NonNullable<FeeBilling['period']> }) {
  const last = new Date(period.to.getTime() - DAY_MS);
  // The year only where the period runs into another one.
  const format = period.from.getUTCFullYear() === last.getUTCFullYear() ? 'MMM d' : 'MMM d, yyyy';
  const from = billingDay(period.from, format);
  const to = billingDay(last, format);
  return (
    // A period into another year can be wider than its column: the title has it all.
    <span title={`${plainDay(period.from)} – ${plainDay(last)}`}>
      <Trans>
        for {from} – {to}
      </Trans>
    </span>
  );
}

/**
 * A supply date, short enough for the Period column: "Sep 2, 2026", or a
 * range that says the month and year once where it can, "Sep 2 – 4, 2026".
 */
const supplyRange = ({ start, end }: { start: string; end?: string }): string => {
  const from = new Date(`${start}T00:00:00Z`);
  const to = end ? new Date(`${end}T00:00:00Z`) : from;
  return new Intl.DateTimeFormat(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatRange(from, to < from ? from : to);
};

/** A fee's quantity, in its pricing unit when it has one: "4 port", or "1". */
const quantityText = (fee: ContractFee) =>
  fee.pricingUnit ? `${fee.quantity} ${fee.pricingUnit}` : String(fee.quantity);

const STATUS_BADGE: Record<ContractFeeStatus, string> = {
  active: 'active',
  ended: 'pending',
  billed: 'info',
  scheduled: 'warning',
  pending: 'warning',
};

/** A day without its year, for a badge: "Dec 12" (UTC). */
const shortDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

// feesFrom: when a change of fees takes effect, for the fees waiting on it.
const statusLabel = (status: ContractFeeStatus, feesFrom: Date): string => {
  switch (status) {
    case 'ended':
      return t`Ended`;
    case 'billed':
      return t`Billed`;
    case 'scheduled':
      return t`Scheduled`;
    case 'pending': {
      const starts = shortDay(feesFrom);
      return t`Starts ${starts}`;
    }
    default:
      return t`Active`;
  }
};

/**
 * For a charge for part of a fee's period, cut short by a stop or a change of
 * fees: the period it covers and what it charges, for a title.
 */
const partTitle = (billing: FeeBilling): string | undefined => {
  if (billing.partTotal === undefined || !billing.period) return undefined;
  const from = plainDay(billing.period.from);
  const to = plainDay(new Date(billing.period.to.getTime() - DAY_MS));
  const amount = money(billing.partTotal);
  return t`Estimate: ${amount} for ${from} – ${to}, part of a period, prorated`;
};

/** A charge for part of a fee's period: what it charges, prorated, as an estimate. */
function PartCharge({ billing }: { billing: FeeBilling }) {
  const amount = money(billing.partTotal ?? 0);
  return (
    <span className="tabular-nums" title={partTitle(billing)}>
      <Trans>≈{amount} prorated</Trans>
    </span>
  );
}

/**
 * Whether a fee's charge is an estimate the schedule can't confirm yet: a
 * part period it prorates, or a renewal after the fees changed, which
 * assumes billing keeps counting periods from the offer's start.
 */
const isEstimate = (billing: FeeBilling, amended: boolean) =>
  amended || billing.partTotal !== undefined;

/** A renewal date, marked "≈" when it's an estimate. */
function RenewalDay({ billing, amended }: { billing: FeeBilling; amended: boolean }) {
  if (!isEstimate(billing, amended)) return billingDay(billing.date);
  return (
    <span title={partTitle(billing) ?? t`Estimate: worked out from the offer's schedule`}>
      ≈ {billingDay(billing.date)}
    </span>
  );
}

/** The number on an invoice, linked to its document when it has one. */
function InvoiceLink({ invoice }: { invoice: Invoice }) {
  const label =
    getStripeInvoiceNumber(invoice) || invoice.status?.number || invoice.metadata?.name || '';
  const documentUri = invoice.status?.documentUri;
  return documentUri ? (
    <a
      href={documentUri}
      target="_blank"
      rel="noopener noreferrer"
      title={t`Open invoice ${label}`}
      className="font-mono underline underline-offset-2">
      {label}
    </a>
  ) : (
    <span className="font-mono" title={label}>
      {label}
    </span>
  );
}

/**
 * How a fee is taxed, when its pricing says: its tax code, or that it isn't
 * taxable. Nothing for a fee without either, which is taxed at the account's
 * default code like most.
 */
function FeeTax({ tax }: { tax: ContractFeeRow['fee']['tax'] }) {
  if (tax?.taxable === false) return <Trans>Not taxable</Trans>;
  const code = tax?.code;
  if (!code) return null;
  return (
    <Trans>
      Tax <span className="font-mono">{code}</span>
    </Trans>
  );
}

/**
 * The note under a fee's name: its SKU, the service it's for and how it's
 * taxed, as each applies. Each part stays whole, so a narrow column breaks
 * the note between parts.
 */
function FeeDetail({ row }: { row: FeeLine }) {
  const { fee, serviceName } = row;
  const parts = [
    { key: 'sku', node: fee.sku ? t`SKU ${fee.sku}` : null },
    { key: 'service', node: serviceName ?? null },
    {
      key: 'tax',
      node: fee.tax?.taxable === false || fee.tax?.code ? <FeeTax tax={fee.tax} /> : null,
    },
  ].filter((part) => part.node);
  return parts.map((part, index) => (
    <Fragment key={part.key}>
      {index > 0 ? ' · ' : null}
      <span className="whitespace-nowrap">{part.node}</span>
    </Fragment>
  ));
}

/** Whether a fee has anything for the note under its name. */
const hasFeeDetail = ({ fee, serviceName }: FeeLine) =>
  Boolean(fee.sku || serviceName || fee.tax?.taxable === false || fee.tax?.code);

type LineColumn = 'fee' | 'quantity' | 'price' | 'period' | 'amount';

/**
 * The columns every version's table has: the fee, its quantity and price, how
 * often it renews, and what it comes to. A fee that has ended is greyed.
 */
const lineColumns = (width: Record<LineColumn, number>) => ({
  fee: lineHelper.display({
    id: 'fee',
    enableSorting: false,
    size: width.fee,
    header: ({ column }) => <ListColumnHeader column={column} title={t`Service`} />,
    cell: ({ row }) => {
      const { fee, status } = row.original;
      return (
        <TwoLines
          strong
          wrap
          muted={status === 'ended'}
          primary={<span title={fee.description ?? fee.label}>{fee.label}</span>}
          secondary={hasFeeDetail(row.original) ? <FeeDetail row={row.original} /> : undefined}
        />
      );
    },
  }),
  quantity: lineHelper.display({
    id: 'quantity',
    enableSorting: false,
    size: width.quantity,
    header: ({ column }) => (
      <div className="text-right">
        <ListColumnHeader column={column} title={t`Quantity`} />
      </div>
    ),
    cell: ({ row }) => {
      const { fee, status } = row.original;
      return (
        <TwoLines
          align="right"
          muted={status === 'ended'}
          primary={
            <span className="tabular-nums" title={quantityText(fee)}>
              {quantityText(fee)}
            </span>
          }
        />
      );
    },
  }),
  price: lineHelper.display({
    id: 'price',
    enableSorting: false,
    size: width.price,
    header: ({ column }) => (
      <div className="text-right">
        <ListColumnHeader column={column} title={t`Price`} />
      </div>
    ),
    cell: ({ row }) => {
      const { fee, status } = row.original;
      const discount = fee.discount;
      // The price of one: the list price for the unit, before any discount.
      return (
        <TwoLines
          align="right"
          muted={status === 'ended'}
          primary={
            <span className="tabular-nums">{formatMoney(fee.amount, CONTRACT_CURRENCY)}</span>
          }
          secondary={discount ? <Trans>{discount}% off</Trans> : undefined}
        />
      );
    },
  }),
  period: lineHelper.display({
    id: 'period',
    enableSorting: false,
    size: width.period,
    // How often the fee renews. Billing invoices each fee on the same
    // interval, so it's also how often it bills.
    header: ({ column }) => <ListColumnHeader column={column} title={t`Period`} />,
    cell: ({ row }) => {
      const { fee, status } = row.original;
      const timing = feeTimingLabel(fee);
      // A one-time fee's supply date, when it has one, is its invoice line's
      // period: it says more than when it's charged, which Last renewal has.
      const supplyDate =
        fee.chargeType === 'OneTime' && fee.servicePeriod?.start ? fee.servicePeriod : undefined;
      return (
        <TwoLines
          muted={status === 'ended'}
          primary={fee.chargeType === 'OneTime' ? t`One time` : feeIntervalLabel(fee)}
          secondary={
            supplyDate ? (
              <span title={`${supplyDateText(supplyDate)} · ${timing}`}>
                <Trans>Supplied {supplyRange(supplyDate)}</Trans>
              </span>
            ) : fee.periods ? (
              `${timing}, ${feeMonthsText(fee.periods, fee.interval)}`
            ) : (
              timing
            )
          }
        />
      );
    },
  }),
  amount: lineHelper.display({
    id: 'amount',
    enableSorting: false,
    size: width.amount,
    header: ({ column }) => (
      <div className="text-right">
        <ListColumnHeader column={column} title={t`Amount`} />
      </div>
    ),
    cell: ({ row }) => {
      const { fee, amount, status } = row.original;
      return (
        <TwoLines
          strong
          align="right"
          muted={status === 'ended'}
          primary={<span className="tabular-nums">{formatMoney(amount, CONTRACT_CURRENCY)}</span>}
          secondary={feePerText(fee)}
        />
      );
    },
  }),
});

// feesFrom and amended: when the fees took effect, for a contract whose fees
// were changed after it started (see ContractView).
const buildColumns = ({ feesFrom, amended }: { feesFrom: Date; amended: boolean }) => {
  const line = lineColumns(COLUMN_WIDTH);
  return [
    line.fee,
    line.quantity,
    line.price,
    line.period,
    columnHelper.display({
      id: 'lastBilled',
      enableSorting: false,
      size: COLUMN_WIDTH.lastBilled,
      // A fee renews when it bills, so its last renewal is its last bill.
      header: ({ column }) => <ListColumnHeader column={column} title={t`Last renewal`} />,
      cell: ({ row }) => {
        const { lastBilled, lastInvoice, status } = row.original;
        if (!lastBilled) {
          // Amended, a fee may have been billed under the earlier version of
          // the contract, which isn't published: there's no saying.
          return amended ? (
            <Text
              size="xs"
              textColor="muted"
              title={t`Not known before the services changed on ${plainDay(feesFrom)}`}>
              —
            </Text>
          ) : (
            <Text size="xs" textColor="muted">
              <Trans>Not billed yet</Trans>
            </Text>
          );
        }
        return (
          <TwoLines
            muted={status === 'ended'}
            primary={<RenewalDay billing={lastBilled} amended={amended} />}
            secondary={
              lastInvoice ? (
                <InvoiceLink invoice={lastInvoice} />
              ) : lastBilled.partTotal !== undefined ? (
                <PartCharge billing={lastBilled} />
              ) : undefined
            }
          />
        );
      },
    }),
    columnHelper.display({
      id: 'nextBill',
      enableSorting: false,
      size: COLUMN_WIDTH.nextBill,
      header: ({ column }) => <ListColumnHeader column={column} title={t`Next renewal`} />,
      cell: ({ row }) => {
        const { fee, nextBill } = row.original;
        if (!nextBill) {
          return (
            <Text size="xs" textColor="muted">
              {fee.chargeType === 'OneTime' ? (
                <Trans>Doesn&apos;t renew</Trans>
              ) : (
                <Trans>No more renewals</Trans>
              )}
            </Text>
          );
        }
        return (
          <TwoLines
            primary={<RenewalDay billing={nextBill} amended={amended} />}
            secondary={
              nextBill.partTotal !== undefined ? (
                <PartCharge billing={nextBill} />
              ) : nextBill.period ? (
                <ChargePeriod period={nextBill.period} />
              ) : undefined
            }
          />
        );
      },
    }),
    columnHelper.display({
      id: 'ends',
      enableSorting: false,
      size: COLUMN_WIDTH.ends,
      header: ({ column }) => <ListColumnHeader column={column} title={t`Ends`} />,
      cell: ({ row }) => {
        const { fee, endsAt, endReason, status } = row.original;
        if (fee.chargeType === 'OneTime') {
          return (
            <Text size="xs" textColor="muted">
              <Trans>Billed once</Trans>
            </Text>
          );
        }
        if (!endsAt) {
          return (
            <Text size="xs" textColor="muted">
              <Trans>No end date</Trans>
            </Text>
          );
        }
        const months = fee.periods ? feeMonthsText(fee.periods, fee.interval) : '';
        return (
          <TwoLines
            muted={status === 'ended'}
            primary={billingDay(endsAt)}
            secondary={
              endReason === 'contractStop' ? (
                status === 'ended' ? (
                  <Trans>offer stopped</Trans>
                ) : (
                  <Trans>offer stops</Trans>
                )
              ) : endReason === 'replaced' ? (
                status === 'ended' ? (
                  <Trans>offer changed</Trans>
                ) : (
                  <Trans>offer changes</Trans>
                )
              ) : months ? (
                <Trans>after {months}</Trans>
              ) : undefined
            }
          />
        );
      },
    }),
    line.amount,
    columnHelper.display({
      id: 'status',
      enableSorting: false,
      size: COLUMN_WIDTH.status,
      header: ({ column }) => <ListColumnHeader column={column} title={t`Status`} />,
      cell: ({ row }) => (
        <BadgeState
          state={STATUS_BADGE[row.original.status]}
          message={statusLabel(row.original.status, feesFrom)}
        />
      ),
    }),
  ];
};

/** A group's header: its name, then what its fees come to. */
function GroupTitle({ name, totals }: { name: ReactNode; totals: ReactNode }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="text-foreground shrink-0 font-medium">{name}</span>
      <span className="text-muted-foreground truncate font-normal tabular-nums">{totals}</span>
    </span>
  );
}

/** What a version's recurring fees come to, per interval: "$1,000.00 per month". */
const recurringTotalsText = (lines: readonly FeeLine[]) => {
  const per = (interval: 'monthly' | 'quarterly' | 'annual') => {
    const total = lines
      .filter((line) => line.fee.chargeType === 'Recurring')
      .filter((line) => (line.fee.interval ?? 'monthly') === interval)
      .reduce((sum, line) => sum + line.amount, 0);
    return total > 0 ? money(total) : undefined;
  };
  return recurringPerTexts({
    monthly: per('monthly'),
    quarterly: per('quarterly'),
    annual: per('annual'),
  }).join(' · ');
};

/**
 * Says which version of the offer is shown when it isn't the newest: the
 * one billed today, while a change waits for its date, or an earlier one.
 */
function ShownVersionNotice({
  version,
  next,
  onBack,
}: {
  version: OfferVersionPeriod;
  next?: OfferVersionPeriod;
  onBack: () => void;
}) {
  // As plain text: the notice lays out each element of its text on a line of its own.
  const from = plainDay(version.from);
  const through = version.through ? plainDay(version.through) : '';
  const nextFrom = next ? plainDay(next.from) : '';
  return (
    <Alert variant="info" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Icon icon={History} size={16} className="shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <AlertTitle>
          {version.role === 'current' ? (
            <Trans>The version billed today</Trans>
          ) : (
            <Trans>An earlier version of this offer</Trans>
          )}
        </AlertTitle>
        <AlertDescription>
          {version.role === 'current' ? (
            <Trans>
              The account is billed on these services until {through}. The changed services take
              effect on {nextFrom}.
            </Trans>
          ) : (
            <Trans>
              The account was billed on these services from {from} to {through}.
            </Trans>
          )}
        </AlertDescription>
      </div>
      <Button type="quaternary" theme="borderless" size="small" onClick={onBack}>
        <Trans>Back to latest version</Trans>
      </Button>
    </Alert>
  );
}

/**
 * The contract's fees as a table, one row per fee, recurring fees then
 * one-time ones, each group headed by what it comes to. The dates are the
 * invoice schedule's, and an invoice number is beside a fee's last charge
 * when one can be matched to it by date. A fee's own tax code is in the note
 * under its name; the codes come with the contract's offer, so they fill in
 * once it has loaded.
 *
 * While a change of fees waits for its date, a notice says the fees listed
 * aren't billed yet: the earlier ones, which billing doesn't publish, are.
 */
export function ContractFeesCard({
  view,
  contract,
  invoiceDay,
  invoices,
  invoicesSince,
  serviceName,
  versionPicker,
  shownVersion,
}: {
  view: ContractView;
  contract: ContractState;
  /** Set when the contract bills on the account's invoice day. */
  invoiceDay?: number;
  /** The account's invoices, once loaded, to find the one a charge went on. */
  invoices?: Invoice[];
  /** When the account went onto the contract: earlier invoices aren't its. */
  invoicesSince: Date;
  /** A service's display name, for the fees that are for one. */
  serviceName: (serviceRef: string) => string | undefined;
  /** Picks another version of the offer, when it has more than one. */
  versionPicker?: ReactNode;
  /**
   * Set when a version other than the newest is shown: the view is that
   * version's fees, up to when the next one took over.
   */
  shownVersion?: {
    version: OfferVersionPeriod;
    /** The version after it, which replaced it or is about to. */
    next?: OfferVersionPeriod;
    /** Goes back to the newest version. */
    onBack: () => void;
  };
}) {
  const [filter, setFilter] = useState<FeeFilter>('all');
  const { feesFrom, amended, pending } = view;
  const columns = useMemo(
    () => buildColumns({ feesFrom, amended }) as ColumnDef<FeeTableRow, unknown>[],
    [feesFrom, amended]
  );
  const rows = useMemo(
    (): FeeTableRow[] =>
      view.rows.map((row) => ({
        ...row,
        serviceName: row.fee.serviceRef
          ? (serviceName(row.fee.serviceRef) ?? row.fee.serviceRef)
          : undefined,
        lastInvoice:
          row.lastBilled && invoices
            ? invoiceForBillingDate(invoices, row.lastBilled.date, { since: invoicesSince })
            : undefined,
      })),
    [view.rows, invoices, invoicesSince, serviceName]
  );
  const shown = rows.filter(
    (row) =>
      filter === 'all' ||
      (filter === 'active' ? isOpenFeeStatus(row.status) : !isOpenFeeStatus(row.status))
  );

  // A version that's been replaced has nothing still running: say what its
  // fees came to.
  const recurringTotals =
    shownVersion?.version.role === 'past'
      ? recurringTotalsText(rows)
      : recurringPerTexts({
          monthly: view.recurring.monthly > 0 ? money(view.recurring.monthly) : undefined,
          quarterly: view.recurring.quarterly > 0 ? money(view.recurring.quarterly) : undefined,
          annual: view.recurring.annual > 0 ? money(view.recurring.annual) : undefined,
        }).join(' · ');
  const oneTimeTotal = money(view.oneTimeTotal);
  const groups: GroupedTableGroup<FeeTableRow>[] = [
    {
      id: 'recurring',
      title: (
        <GroupTitle
          name={<Trans>Recurring</Trans>}
          totals={recurringTotals || <Trans>None still running</Trans>}
        />
      ),
      rows: shown.filter((row) => row.fee.chargeType === 'Recurring'),
    },
    {
      id: 'one-time',
      title: (
        <GroupTitle
          name={<Trans>One-time</Trans>}
          totals={
            contract.started ? (
              <Trans>{oneTimeTotal} · charged when the offer started</Trans>
            ) : (
              <Trans>{oneTimeTotal} · charged when the offer starts</Trans>
            )
          }
        />
      ),
      rows: shown.filter((row) => row.fee.chargeType === 'OneTime'),
    },
  ].filter((group) => group.rows.length > 0);

  const count = rows.length;
  const feeCount = <Plural value={count} one="# service" other="# services" />;
  const active = rows.filter((row) => isOpenFeeStatus(row.status)).length;
  const day = contractBillingDay(contract.startsAt, invoiceDay);
  const billsOn = invoiceDay
    ? t`bills on day ${day} of each month, the account's invoice day`
    : contract.started
      ? t`bills on day ${day} of each month, the day the offer started`
      : t`bills on day ${day} of each month, the day the offer starts`;
  const changeDay = billingDay(feesFrom);
  // Whether any figure is marked "≈", to say what it means under the table.
  const hasEstimates = view.rows.some(
    ({ lastBilled, nextBill }) =>
      (lastBilled && isEstimate(lastBilled, amended)) || (nextBill && isEstimate(nextBill, amended))
  );
  const shownFrom = shownVersion ? plainDay(shownVersion.version.from) : '';
  const shownThrough = shownVersion?.version.through ? plainDay(shownVersion.version.through) : '';

  return (
    <TableCard
      framed={false}
      contentClassName="flex flex-col gap-3"
      title={<Trans>Services</Trans>}
      description={
        shownVersion ? (
          <Trans>
            {feeCount} · {shownFrom} – {shownThrough} · {billsOn} · amounts before tax
          </Trans>
        ) : pending ? (
          <Trans>
            {feeCount} · from {changeDay} · {billsOn} · amounts before tax
          </Trans>
        ) : amended ? (
          <Trans>
            {feeCount} · {active} active · services changed {changeDay} · {billsOn} · amounts before
            tax
          </Trans>
        ) : (
          <Trans>
            {feeCount} · {active} active · {billsOn} · amounts before tax
          </Trans>
        )
      }
      action={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {versionPicker}
          <Tabs value={filter} onValueChange={(value) => setFilter(value as FeeFilter)}>
            <TabsList aria-label={t`Filter services`}>
              <TabsTrigger value="all">
                <Trans>All</Trans>
              </TabsTrigger>
              <TabsTrigger value="active">
                <Trans>Active</Trans>
              </TabsTrigger>
              <TabsTrigger value="ended">
                <Trans>Ended</Trans>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      }>
      {shownVersion ? (
        <ShownVersionNotice {...shownVersion} />
      ) : pending ? (
        <Alert variant="info">
          <Icon icon={CalendarClock} size={16} className="shrink-0" aria-hidden />
          <AlertTitle>
            <Trans>These services take effect on {changeDay}</Trans>
          </AlertTitle>
          <AlertDescription>
            {versionPicker ? (
              <Trans>
                Until then the account is billed on the earlier version of the offer, which you can
                pick from the versions above. Nothing below has been billed yet.
              </Trans>
            ) : (
              <Trans>
                Until then the account is billed on the earlier version of the offer, which
                isn&apos;t shown here. Nothing below has been billed yet.
              </Trans>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={TABLE_CARD_FRAME_CLASS}>
        {count === 0 ? (
          <EmptyState
            size="sm"
            title={<Trans>This offer has no fixed services</Trans>}
            description={<Trans>Anything it charges is billed by usage.</Trans>}
          />
        ) : (
          <GroupedTable<FeeTableRow>
            columns={columns}
            groups={groups}
            getRowId={(row) => row.fee.name}
            // The card's frame draws the border; the table scrolls sideways
            // inside it when the page is narrow.
            className="[&>div:last-child]:rounded-none [&>div:last-child]:border-0"
            headerRowClassName={LIST_TABLE_HEADER_ROW_CLASS}
            headerCellClassName={FEE_HEADER_CELL_CLASS}
            bodyClassName={EMBEDDED_TABLE_BODY_CLASS}
            rowClassName={LIST_TABLE_ROW_CLASS}
            cellClassName={FEE_CELL_CLASS}
            groupHeaderClassName="h-9 px-3 text-xs"
            empty={
              <EmptyState
                size="sm"
                title={
                  filter === 'active' ? (
                    <Trans>No services are active</Trans>
                  ) : (
                    <Trans>No services have ended</Trans>
                  )
                }
              />
            }
          />
        )}
      </div>
      {hasEstimates ? (
        <Text size="xs" textColor="muted">
          <Trans>
            ≈ Estimated from the offer&apos;s schedule. Prorated part periods and renewals after an
            offer change haven&apos;t been checked against a real invoice yet.
          </Trans>
        </Text>
      ) : null}
    </TableCard>
  );
}
