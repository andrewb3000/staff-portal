import {
  discountedFeeTotal,
  feeEndsAt,
  getContractFees,
  recurringTotals,
  type ContractFee,
  type FeeInterval,
} from './contract';
import {
  contractUsageRates,
  type ContractVersion,
  type ContractView,
  type ContractViewFee,
  type UsageRateRow,
} from './contract-view';
import type { ComMiloapisBillingV1Alpha1ServicePricing } from '@openapi/billing.miloapis.com/v1alpha1';

/**
 * The account's Services page: what the customer has, by service. Every
 * line is one of the contract's fees or one of its usage rates, grouped
 * under the catalog service it's for, with where it stands and since when.
 * It reads the same contract data as the rest of the billing pages, but a
 * contract's fees change often, so the page is about the services, and
 * shows a change of fees as marks on the lines it touches.
 */

/** A fee or usage rate in one version of the contract, reduced to what tells versions apart. */
interface VersionLine {
  kind: 'fee' | 'usage';
  /** Its pricing's name. */
  name: string;
  basedOn?: string;
  label: string;
  serviceRef: string;
  /** What it charges: a change here is a new price. */
  price: string;
  /** How it's charged: a change here alone is a change of terms. */
  terms: string;
  fee?: ContractFee;
  usage?: UsageRateRow;
}

const feeLine = (fee: ContractFee): VersionLine => ({
  kind: 'fee',
  name: fee.name,
  basedOn: fee.basedOn,
  label: fee.label,
  serviceRef: fee.serviceRef ?? '',
  price: [fee.chargeType, fee.interval ?? '', discountedFeeTotal(fee)].join('|'),
  terms: [
    fee.amount,
    fee.quantity,
    fee.discount ?? 0,
    fee.billingTiming ?? '',
    fee.periods ?? '',
  ].join('|'),
  fee,
});

const usageLine = (usage: UsageRateRow): VersionLine => ({
  kind: 'usage',
  name: usage.name,
  basedOn: usage.basedOn,
  label: usage.label,
  serviceRef: usage.serviceRef ?? '',
  price: JSON.stringify((usage.rate?.lines ?? []).map((line) => [line.label, line.amount])),
  terms: '',
  usage,
});

/**
 * Which line of an older version each line of a newer one carries on from.
 * Tried in order of certainty, and only where it's one to one:
 *
 * 1. the same pricing: an unchanged fee keeps its pricing between versions,
 *    with its quantity, discount and timing on the Offer;
 * 2. the same list pricing behind it: a customer's own amount is a new
 *    pricing based on the list one each time it changes;
 * 3. the same name for the same service: a contract's own fee gets a new
 *    pricing when its amount changes, and nothing else links the two.
 *
 * A line with no counterpart is new, and an older one nothing carries on
 * from is dropped. A fee renamed and repriced at once reads as one of each.
 */
const matchLines = (
  newer: readonly VersionLine[],
  older: readonly VersionLine[]
): Map<string, VersionLine> => {
  const matched = new Map<string, VersionLine>();
  const taken = new Set<string>();
  const rules: ((a: VersionLine, b: VersionLine) => boolean)[] = [
    (a, b) => a.name === b.name,
    (a, b) =>
      a.basedOn === b.name ||
      b.basedOn === a.name ||
      (a.basedOn !== undefined && a.basedOn === b.basedOn),
    (a, b) =>
      a.label === b.label &&
      a.serviceRef === b.serviceRef &&
      a.fee?.chargeType === b.fee?.chargeType,
  ];
  rules.forEach((same) => {
    const open = newer.filter((line) => !matched.has(line.name));
    const left = older.filter((line) => !taken.has(line.name));
    open.forEach((line) => {
      const candidates = left.filter(
        (other) => other.kind === line.kind && !taken.has(other.name) && same(line, other)
      );
      if (candidates.length !== 1) return;
      const [candidate] = candidates;
      // Two new lines alike can't both carry on from the one old line.
      const rivals = open.filter(
        (other) => other.kind === line.kind && !matched.has(other.name) && same(other, candidate)
      );
      if (rivals.length !== 1) return;
      matched.set(line.name, candidate);
      taken.add(candidate.name);
    });
  });
  return matched;
};

/** How the latest change of fees touches a line still on the contract. */
export interface LineChange {
  /** A different amount or rate, only different terms, or a line the change adds. */
  kind: 'price' | 'terms' | 'starts';
  /** The line before the change, for one that carries on. */
  previousFee?: ContractFee;
  previousUsage?: UsageRateRow;
}

/** What the contract's versions say about its lines: since when, and the latest change. */
export interface ContractServiceChanges {
  /** When the latest change of fees took, or takes, effect. */
  at: Date;
  /** Since when each current line has been on the contract, by pricing name. */
  since: Map<string, Date>;
  /** The current lines the latest change touched, by pricing name. */
  changes: Map<string, LineChange>;
  /** Recurring fees the latest change drops, with since when they'd been charged. */
  removedFees: { fee: ContractFee; since: Date }[];
  /** Usage rates the latest change drops. */
  removedUsage: { usage: UsageRateRow; since: Date }[];
}

/**
 * What changed between the contract's versions, from the pricing snapshots
 * its Offers keep (see contractVersions): since when each current line has
 * been charged, and what the latest change added, repriced and dropped.
 * Undefined for a contract never amended, or whose versions aren't known:
 * then nothing is said per line.
 */
export const contractServiceChanges = ({
  versions,
  listPricings,
  startsAt,
  invoiceDay,
}: {
  versions: readonly ContractVersion[] | undefined;
  /** The platform's pricings, for the list rate behind a customer's own. */
  listPricings: readonly ComMiloapisBillingV1Alpha1ServicePricing[];
  startsAt: Date;
  invoiceDay?: number;
}): ContractServiceChanges | undefined => {
  if (!versions || versions.length < 2) return undefined;
  const lines = versions.map(({ offer }) => [
    ...getContractFees(offer).map(feeLine),
    ...contractUsageRates(offer, listPricings).map(usageLine),
  ]);
  // Since when each version's lines had been charged, carried from version to version.
  const sinceByVersion = versions.slice(1).reduce(
    (known, version, index) => {
      const before = known[known.length - 1];
      const carried = matchLines(lines[index + 1], lines[index]);
      return [
        ...known,
        new Map(
          lines[index + 1].map((line) => {
            const from = carried.get(line.name);
            return [line.name, (from && before.get(from.name)) ?? version.effectiveAt];
          })
        ),
      ];
    },
    [new Map(lines[0].map((line) => [line.name, versions[0].effectiveAt]))]
  );
  const last = versions.length - 1;
  const at = versions[last].effectiveAt;
  const current = lines[last];
  const previous = lines[last - 1];
  const carried = matchLines(current, previous);
  const kept = new Set([...carried.values()].map((line) => line.name));
  const previousSince = sinceByVersion[last - 1];
  const dropped = previous.filter((line) => !kept.has(line.name));
  return {
    at,
    since: sinceByVersion[last],
    changes: new Map(
      current.flatMap((line): [string, LineChange][] => {
        const before = carried.get(line.name);
        if (!before) return [[line.name, { kind: 'starts' }]];
        if (before.price === line.price && before.terms === line.terms) return [];
        return [
          [
            line.name,
            {
              kind: before.price === line.price ? 'terms' : 'price',
              previousFee: before.fee,
              previousUsage: before.usage,
            },
          ],
        ];
      })
    ),
    removedFees: dropped.flatMap(({ fee, name }) => {
      // A one-time fee was charged at the start, and a fee whose periods ran
      // out before the change ended on its own: neither is dropped by it.
      if (!fee || fee.chargeType !== 'Recurring') return [];
      const ownEnd = fee.periods
        ? feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay)
        : undefined;
      if (ownEnd && ownEnd.getTime() <= at.getTime()) return [];
      return [{ fee, since: previousSince.get(name) ?? startsAt }];
    }),
    removedUsage: dropped.flatMap(({ usage, name }) =>
      usage ? [{ usage, since: previousSince.get(name) ?? startsAt }] : []
    ),
  };
};

/**
 * Where a line stands: charged now, still to start, finished, or, for a
 * one-time fee, charged already.
 */
export type ServiceLineStatus = 'active' | 'starting' | 'ended' | 'billed';

/** A mark on a line the latest change of fees touches. */
export interface ServiceLineChange {
  /** A new amount or rate, new terms at the same amount, or the line is dropped. */
  kind: 'price' | 'terms' | 'ends';
  /** When the change took, or takes, effect. */
  at: Date;
  previousFee?: ContractFee;
  previousUsage?: UsageRateRow;
}

/** One line of a service: one of the contract's fees, or one of its usage rates. */
export interface ServiceLine {
  /** Unique on the page. */
  key: string;
  fee?: ContractViewFee;
  usage?: UsageRateRow;
  /** A fee's charge each period, after its discount. */
  amount?: number;
  status: ServiceLineStatus;
  /** When a starting line starts, or an ended one ended. */
  statusAt?: Date;
  /** Since when it has been charged; unset for one still to start. */
  since?: Date;
  /** When a line still running stops, if it has an end. */
  endsAt?: Date;
  change?: ServiceLineChange;
}

/** A catalog service and the contract's lines for it. */
export interface ServiceGroup {
  /** The service's reference, or '' for lines that aren't for one. */
  serviceRef: string;
  /** Its display name, or '' for lines that aren't for a service. */
  name: string;
  lines: ServiceLine[];
  /** What its fees still running come to each period, after discounts. */
  recurring: Record<FeeInterval, number>;
}

/** Whether a line is charged now or still to start, as against finished. */
export const isOpenServiceLine = (line: ServiceLine) =>
  line.status === 'active' || line.status === 'starting';

/**
 * The contract's fees and usage rates as lines, grouped by service: groups
 * by name with the lines that aren't for a service last, and in each its
 * fees, then its usage rates.
 *
 * While a change of fees waits for its date, what's said about each line
 * depends on whether the earlier version is known (`changes`). Known, a
 * line that carries on is active with its change marked, a new one is
 * starting, and one the change drops is listed with when it ends. Unknown,
 * every line is starting on the change's date, since which of them are
 * charged today can't be told.
 */
export const buildServiceGroups = ({
  view,
  usageRates,
  startsAt,
  started,
  stop,
  changes,
  now,
  serviceName,
}: {
  view: ContractView;
  /** The contract's usage rates; none when it doesn't bill usage. */
  usageRates: readonly UsageRateRow[];
  startsAt: Date;
  started: boolean;
  /** When the contract stops or stopped, if it does (see contractStopsAt). */
  stop?: Date;
  changes?: ContractServiceChanges;
  now: Date;
  /** A service's display name, when the catalog has it. */
  serviceName: (serviceRef: string) => string | undefined;
}): ServiceGroup[] => {
  const { pending, amended, feesFrom } = view;
  const since = (name: string) => changes?.since.get(name) ?? (amended ? feesFrom : startsAt);
  // A line the waiting change adds, or any line when the earlier version isn't known.
  const startsWithChange = (name: string) =>
    pending && (!changes || changes.changes.get(name)?.kind === 'starts');
  const mark = (name: string): ServiceLineChange | undefined => {
    const change = changes?.changes.get(name);
    return change && changes && change.kind !== 'starts'
      ? { ...change, kind: change.kind, at: changes.at }
      : undefined;
  };
  const stopped = Boolean(stop && stop.getTime() <= now.getTime());

  const feeLines = view.rows.map((row): ServiceLine => {
    const { fee } = row;
    const base = { key: `fee:${fee.name}`, fee, amount: row.amount };
    if (row.status === 'scheduled') return { ...base, status: 'starting', statusAt: startsAt };
    if (row.status === 'billed') return { ...base, status: 'billed', since: startsAt };
    if (row.status === 'ended') {
      return { ...base, status: 'ended', statusAt: row.endsAt, since: since(fee.name) };
    }
    if (startsWithChange(fee.name)) {
      return { ...base, status: 'starting', statusAt: feesFrom, endsAt: row.endsAt };
    }
    return {
      ...base,
      status: 'active',
      since: since(fee.name),
      endsAt: row.endsAt,
      change: mark(fee.name),
    };
  });
  const usageLines = usageRates.map((usage): ServiceLine => {
    const base = { key: `usage:${usage.name}`, usage };
    if (!started) return { ...base, status: 'starting', statusAt: startsAt };
    if (stopped) return { ...base, status: 'ended', statusAt: stop, since: since(usage.name) };
    if (startsWithChange(usage.name)) return { ...base, status: 'starting', statusAt: feesFrom };
    return {
      ...base,
      status: 'active',
      since: since(usage.name),
      endsAt: stop,
      change: mark(usage.name),
    };
  });
  // What the waiting change drops is still charged until its date.
  const dropped = pending && changes ? changes : undefined;
  const ends: ServiceLineChange | undefined = dropped
    ? { kind: 'ends', at: dropped.at }
    : undefined;
  const removedFees = (dropped?.removedFees ?? []).map(({ fee, since: from }): ServiceLine => ({
    key: `fee:${fee.name}`,
    fee,
    amount: discountedFeeTotal(fee),
    status: 'active',
    since: from,
    endsAt: dropped?.at,
    change: ends,
  }));
  const removedUsage = (dropped?.removedUsage ?? []).map(({ usage, since: from }): ServiceLine => ({
    key: `usage:${usage.name}`,
    usage,
    status: 'active',
    since: from,
    endsAt: dropped?.at,
    change: ends,
  }));

  const lines = [...feeLines, ...removedFees, ...usageLines, ...removedUsage];
  const refs = [
    ...new Set(lines.map((line) => line.fee?.serviceRef ?? line.usage?.serviceRef ?? '')),
  ];
  return refs
    .map((serviceRef): ServiceGroup => {
      const own = lines.filter(
        (line) => (line.fee?.serviceRef ?? line.usage?.serviceRef ?? '') === serviceRef
      );
      return {
        serviceRef,
        name: serviceRef ? (serviceName(serviceRef) ?? serviceRef) : '',
        lines: own,
        recurring: recurringTotals(
          own.flatMap((line) =>
            line.fee && isOpenServiceLine(line) && line.change?.kind !== 'ends'
              ? [{ ...line.fee, amount: line.amount ?? 0, quantity: 1 }]
              : []
          )
        ),
      };
    })
    .sort(
      (a, b) =>
        Number(a.serviceRef === '') - Number(b.serviceRef === '') || a.name.localeCompare(b.name)
    );
};
