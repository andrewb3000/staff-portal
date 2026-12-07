import type { BillingAccount } from '../utils';
import { getContractFees } from './contract';
import {
  buildServiceGroups,
  contractServiceChanges,
  isOpenServiceLine,
  type ServiceGroup,
} from './contract-services';
import {
  buildContractView,
  contractFeesVersion,
  contractNextInvoice,
  contractUsageRates,
  contractVersions,
  offerVersionPeriods,
} from './contract-view';
import type {
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const day = (date: Date | undefined) => date?.toISOString().slice(0, 10);

type Snapshot = Record<string, unknown>;

/** A recurring fee in an Offer's snapshot, monthly in advance unless it says. */
const recurring = (
  name: string,
  displayName: string,
  amount: string,
  { serviceRef, basedOn, ...ref }: Snapshot = {}
): Snapshot => ({
  name,
  ...ref,
  spec: { chargeType: 'Recurring', interval: 'monthly', amount, displayName, serviceRef, basedOn },
});

const usage = (name: string, displayName: string, flat: string, spec: Snapshot = {}): Snapshot => ({
  name,
  spec: {
    chargeType: 'Usage',
    displayName,
    serviceRef: 'compute.datumapis.com',
    pricingUnit: 'hr',
    rates: [{ flat }],
    ...spec,
  },
});

/** A published version of the contract's fees: an Offer with its pricing snapshot. */
const version = (name: string, created: string, servicePricings: Snapshot[], draft = false) =>
  ({
    metadata: {
      name,
      creationTimestamp: created,
      labels: { 'billing.miloapis.com/contract-billing-account': 'ba-test' },
    },
    spec: {
      launchStage: draft ? 'Draft' : 'GA',
      chargeTypes: ['OneTime', 'Recurring', 'Usage'],
      servicePricingRefs: servicePricings.map((snapshot) => ({ name: snapshot.name })),
      servicePricings,
    },
  }) as unknown as ComMiloapisBillingV1Alpha1Offer;

const COLO = 'colo.datumapis.com';
const NET = 'networking.datumapis.com';

// The contract as it started on 12 November 2026, set up during that day.
const v1 = version('contract-v1', '2026-11-12T22:58:00Z', [
  {
    name: 'v1-install',
    spec: { chargeType: 'OneTime', amount: '2500.00', displayName: 'Install' },
  },
  recurring('v1-cabinet', 'Cabinet', '1200.00', { serviceRef: COLO, quantity: 2 }),
  // A fee from the price list, at its list price.
  recurring('colo-power', 'Committed power', '170.00', { serviceRef: COLO, quantity: 10 }),
  recurring('v1-bandwidth', 'Bandwidth', '2694.00', {
    serviceRef: NET,
    billingTiming: 'InArrears',
  }),
  // One month only: over as the change comes.
  recurring('v1-trial', 'Trial', '90.00', { serviceRef: COLO, periods: 1 }),
  recurring('v1-legacy', 'Legacy link', '500.00', { serviceRef: NET }),
  usage('v1-vcpu', 'vCPU hours', '0.036', { basedOn: 'vcpu' }),
  usage('memory', 'Memory', '0.005'),
]);

// Its fees as changed on 20 November, from the billing date on 12 December.
const v2 = version('contract-v2', '2026-11-20T15:00:00Z', [
  // The same pricing, one more of it.
  recurring('v1-cabinet', 'Cabinet', '1200.00', { serviceRef: COLO, quantity: 3 }),
  recurring('colo-power', 'Committed power', '170.00', { serviceRef: COLO, quantity: 10 }),
  // A new amount is a new pricing, under the same name.
  recurring('v2-bandwidth', 'Bandwidth', '3000.00', {
    serviceRef: NET,
    billingTiming: 'InArrears',
  }),
  recurring('v2-cross-connect', 'Cross connect', '300.00', { serviceRef: COLO, quantity: 4 }),
  // The customer's own rate again, lower: a new pricing based on the same list one.
  usage('v2-vcpu', 'vCPU hours', '0.034', { basedOn: 'vcpu' }),
  usage('memory', 'Memory', '0.005'),
  usage('egress', 'Network egress', '0.05', { serviceRef: NET, pricingUnit: 'GB' }),
]);

const listPricings = [
  { metadata: { name: 'vcpu' }, spec: { chargeType: 'Usage', rates: [{ flat: '0.04' }] } },
] as unknown as ComMiloapisBillingV1Alpha1ServicePricing[];

const startsAt = utc('2026-11-12');
const changeAt = utc('2026-12-12');
const pendingContract = { startsAt, started: true, changeAt };

describe('contractVersions', () => {
  const chain = (
    contractOffers: ComMiloapisBillingV1Alpha1Offer[] | undefined,
    offerName: string,
    contract: Parameters<typeof contractVersions>[0]['contract'] = { startsAt, started: true }
  ) =>
    contractVersions({ contract, offerName, contractOffers })?.map(
      ({ offer, effectiveAt }) => `${offer.metadata?.name} ${day(effectiveAt)}`
    );

  it('is the one version of a contract never changed, from its start', () => {
    expect(chain([v1], 'contract-v1')).toEqual(['contract-v1 2026-11-12']);
  });

  it("dates a change that's waiting by the entitlement, and one made by the next billing date", () => {
    expect(chain([v2, v1], 'contract-v2', pendingContract)).toEqual([
      'contract-v1 2026-11-12',
      'contract-v2 2026-12-12',
    ]);
    // Without the provider's mark, once the change is made.
    expect(chain([v1, v2], 'contract-v2')).toEqual([
      'contract-v1 2026-11-12',
      'contract-v2 2026-12-12',
    ]);
  });

  it('leaves out a version replaced before its date, which never took effect', () => {
    const replaced = version('contract-v1b', '2026-11-15T10:00:00Z', []);
    expect(chain([v1, replaced, v2], 'contract-v2', pendingContract)).toEqual([
      'contract-v1 2026-11-12',
      'contract-v2 2026-12-12',
    ]);
    // The same before the contract starts: the last one published is the contract.
    const early = version('contract-v0', '2026-11-05T10:00:00Z', []);
    const beforeStart = version('contract-v1', '2026-11-10T10:00:00Z', []);
    expect(chain([early, beforeStart], 'contract-v1')).toEqual(['contract-v1 2026-11-12']);
  });

  it('ignores drafts', () => {
    const draft = version('contract-draft', '2026-12-01T10:00:00Z', [], true);
    expect(chain([v1, draft], 'contract-v1')).toEqual(['contract-v1 2026-11-12']);
  });

  it("can't tell when the Offers aren't loaded, or the entitlement isn't on the newest", () => {
    expect(chain(undefined, 'contract-v2')).toBeUndefined();
    expect(chain([v1, v2], 'contract-v1')).toBeUndefined();
    expect(chain([], 'contract-v1')).toBeUndefined();
  });
});

describe('offerVersionPeriods', () => {
  const periods = (contract: Parameters<typeof contractVersions>[0]['contract'], now: Date) =>
    offerVersionPeriods(
      contractVersions({ contract, offerName: 'contract-v2', contractOffers: [v1, v2] }) ?? [],
      now
    ).map(({ name, from, through, role }) => `${name} ${day(from)}–${day(through) ?? ''} ${role}`);

  it('ends each version the day before the next took effect, the newest current', () => {
    expect(periods({ startsAt, started: true }, utc('2027-01-05'))).toEqual([
      'contract-v1 2026-11-12–2026-12-11 past',
      'contract-v2 2026-12-12– current',
    ]);
  });

  it('bills the earlier version today while a change waits for its date', () => {
    expect(periods(pendingContract, utc('2026-11-25'))).toEqual([
      'contract-v1 2026-11-12–2026-12-11 current',
      'contract-v2 2026-12-12– next',
    ]);
  });
});

describe('buildContractView for an earlier version', () => {
  // The first version, replaced on 12 December, read on 5 January.
  const view = buildContractView({
    startsAt,
    started: true,
    fees: getContractFees(v1),
    billsUsage: true,
    until: changeAt,
    now: utc('2027-01-05'),
  });
  const row = (label: string) => {
    const found = view.rows.find((candidate) => candidate.fee.label === label);
    return {
      last: day(found?.lastBilled?.date),
      next: day(found?.nextBill?.date),
      ends: day(found?.endsAt),
      endReason: found?.endReason,
      status: found?.status,
    };
  };

  it('stops each fee on the day the next version took over', () => {
    expect(row('Cabinet')).toEqual({
      last: '2026-11-12',
      next: undefined,
      ends: '2026-12-12',
      endReason: 'replaced',
      status: 'ended',
    });
  });

  it('still bills a fee in arrears for its last period, on the change', () => {
    expect(row('Bandwidth')).toMatchObject({ last: '2026-12-12', ends: '2026-12-12' });
  });

  it('charges a fee in arrears for the part of its period before the change, on the change', () => {
    // Quarterly and annual fees in arrears, from 12 November, replaced on 12 December.
    const cut = buildContractView({
      startsAt,
      started: true,
      fees: getContractFees(
        version('arrears', '2026-11-12T22:58:00Z', [
          {
            ...recurring('quarterly', 'Quarterly fee', '20000.00', { billingTiming: 'InArrears' }),
            spec: {
              chargeType: 'Recurring',
              interval: 'quarterly',
              amount: '20000.00',
              displayName: 'Quarterly fee',
            },
          },
          {
            ...recurring('annual', 'Annual fee', '6000.00', { billingTiming: 'InArrears' }),
            spec: {
              chargeType: 'Recurring',
              interval: 'annual',
              amount: '6000.00',
              displayName: 'Annual fee',
            },
          },
        ])
      ),
      billsUsage: false,
      netDays: 30,
      until: changeAt,
      now: utc('2026-12-04'),
    });
    const bill = (label: string) =>
      cut.rows.find((candidate) => candidate.fee.label === label)?.nextBill;
    // 30 of the quarter's 92 days, and 30 of the year's 365.
    expect(bill('Quarterly fee')).toEqual({
      date: changeAt,
      period: { from: startsAt, to: changeAt },
      partTotal: 6521.74,
    });
    expect(bill('Annual fee')?.partTotal).toBe(493.15);
    // One invoice on the change for both, due as the schedule's are.
    expect(cut.schedule.map((invoice) => day(invoice.date))).toEqual(['2026-12-12']);
    expect(cut.schedule[0]).toMatchObject({ total: 7014.89, dueDate: utc('2027-01-11') });
  });

  it("keeps a fee's own end when it came first", () => {
    expect(row('Trial')).toMatchObject({ ends: '2026-12-12', endReason: 'periods' });
    expect(row('Install')).toMatchObject({ last: '2026-11-12', status: 'billed' });
  });
});

describe('contractNextInvoice', () => {
  const account = { metadata: { name: 'ba-test' }, spec: {} } as unknown as BillingAccount;
  const next = (contractOffers: ComMiloapisBillingV1Alpha1Offer[] | undefined) =>
    contractNextInvoice({
      account,
      contract: pendingContract,
      offer: v2,
      offerName: 'contract-v2',
      contractOffers,
      now: utc('2026-11-25'),
    });

  it('puts the version billed today on the change with the new fees', () => {
    const invoice = next([v1, v2]);
    expect(day(invoice?.date)).toBe('2026-12-12');
    // The new fees in advance, and the earlier bandwidth in arrears for its last month;
    // the new bandwidth, in arrears, isn't billed until a month after the change.
    expect(invoice?.charges.map((charge) => `${charge.name} ${charge.total}`).sort()).toEqual([
      'colo-power 1700',
      'v1-bandwidth 2694',
      'v1-cabinet 3600',
      'v2-cross-connect 1200',
    ]);
    expect(invoice).toMatchObject({ total: 9194, billsUsage: true });
  });

  it("doesn't estimate when the version billed today is unknown", () => {
    // The offers couldn't be read, or the change was made outside the editor:
    // the new fees alone would leave out the earlier version's last charges.
    expect(next(undefined)).toBeUndefined();
    expect(next([v2])).toBeUndefined();
  });
});

describe('contractServiceChanges', () => {
  const versions = contractVersions({
    contract: pendingContract,
    offerName: 'contract-v2',
    contractOffers: [v1, v2],
  });
  const changes = contractServiceChanges({ versions, listPricings, startsAt });
  const change = (name: string) => changes?.changes.get(name);

  it("says nothing for a contract never changed, or whose versions aren't known", () => {
    const single = contractVersions({
      contract: { startsAt, started: true },
      offerName: 'contract-v1',
      contractOffers: [v1],
    });
    expect(contractServiceChanges({ versions: single, listPricings, startsAt })).toBeUndefined();
    expect(contractServiceChanges({ versions: undefined, listPricings, startsAt })).toBeUndefined();
  });

  it('dates the change, and leaves an unchanged line unmarked', () => {
    expect(day(changes?.at)).toBe('2026-12-12');
    expect(change('colo-power')).toBeUndefined();
    expect(change('memory')).toBeUndefined();
  });

  it('marks a new price on the same pricing, when its quantity changes what it charges', () => {
    expect(change('v1-cabinet')).toMatchObject({ kind: 'price' });
    expect(change('v1-cabinet')?.previousFee).toMatchObject({ quantity: 2, amount: 1200 });
  });

  it('links a repriced fee to the one of the same name for the same service', () => {
    expect(change('v2-bandwidth')).toMatchObject({ kind: 'price' });
    expect(change('v2-bandwidth')?.previousFee).toMatchObject({
      name: 'v1-bandwidth',
      amount: 2694,
    });
  });

  it("links a customer's own rate to the one before it by the list pricing behind both", () => {
    expect(change('v2-vcpu')).toMatchObject({ kind: 'price' });
    expect(change('v2-vcpu')?.previousUsage?.rate?.low).toBe('0.036');
  });

  it('marks what the change adds', () => {
    expect(change('v2-cross-connect')).toEqual({ kind: 'starts' });
    expect(change('egress')).toEqual({ kind: 'starts' });
  });

  it('lists the recurring fees the change drops, but not ones already over or one-time', () => {
    expect(changes?.removedFees.map(({ fee }) => fee.name)).toEqual(['v1-legacy']);
    expect(day(changes?.removedFees[0].since)).toBe('2026-11-12');
    expect(changes?.removedUsage).toEqual([]);
  });

  it('carries since-when across versions, and starts new lines at the change', () => {
    const since = (name: string) => day(changes?.since.get(name));
    expect(since('v1-cabinet')).toBe('2026-11-12');
    expect(since('colo-power')).toBe('2026-11-12');
    expect(since('v2-bandwidth')).toBe('2026-11-12');
    expect(since('v2-vcpu')).toBe('2026-11-12');
    expect(since('v2-cross-connect')).toBe('2026-12-12');
    expect(since('egress')).toBe('2026-12-12');
  });

  it('marks a change of terms alone as that, not as a new price', () => {
    const advance = version('contract-v3', '2026-12-20T09:00:00Z', [
      recurring('v2-bandwidth', 'Bandwidth', '3000.00', { serviceRef: NET }),
    ]);
    const arrears = version('contract-v2', '2026-11-20T15:00:00Z', [
      recurring('v2-bandwidth', 'Bandwidth', '3000.00', {
        serviceRef: NET,
        billingTiming: 'InArrears',
      }),
    ]);
    const terms = contractServiceChanges({
      versions: contractVersions({
        contract: { startsAt, started: true },
        offerName: 'contract-v3',
        contractOffers: [v1, arrears, advance],
      }),
      listPricings,
      startsAt,
    });
    expect(terms?.changes.get('v2-bandwidth')).toMatchObject({ kind: 'terms' });
    // Three versions on, still since the contract's start.
    expect(day(terms?.since.get('v2-bandwidth'))).toBe('2026-11-12');
    expect(day(terms?.at)).toBe('2027-01-12');
  });

  it("doesn't guess between two lines alike: each reads as dropped and added", () => {
    const twoPorts = version('contract-v1', '2026-11-12T22:58:00Z', [
      recurring('v1-port-a', 'Port', '100.00', { serviceRef: NET }),
      recurring('v1-port-b', 'Port', '120.00', { serviceRef: NET }),
    ]);
    const repriced = version('contract-v2', '2026-11-20T15:00:00Z', [
      recurring('v2-port-a', 'Port', '110.00', { serviceRef: NET }),
      recurring('v2-port-b', 'Port', '130.00', { serviceRef: NET }),
    ]);
    const ambiguous = contractServiceChanges({
      versions: contractVersions({
        contract: pendingContract,
        offerName: 'contract-v2',
        contractOffers: [twoPorts, repriced],
      }),
      listPricings,
      startsAt,
    });
    expect([...(ambiguous?.changes.values() ?? [])]).toEqual([
      { kind: 'starts' },
      { kind: 'starts' },
    ]);
    expect(ambiguous?.removedFees.map(({ fee }) => fee.name)).toEqual(['v1-port-a', 'v1-port-b']);
  });
});

describe('buildServiceGroups', () => {
  const names: Record<string, string> = { [COLO]: 'Colocation', [NET]: 'Networking' };
  const serviceName = (ref: string) => names[ref];
  const line = (groups: ServiceGroup[], key: string) =>
    groups.flatMap((group) => group.lines).find((item) => item.key === key);

  describe('for a contract never changed', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const view = buildContractView({
      startsAt,
      started: true,
      fees: getContractFees(v1),
      billsUsage: true,
      now,
    });
    const groups = buildServiceGroups({
      view,
      usageRates: contractUsageRates(v1, listPricings),
      startsAt,
      started: true,
      now,
      serviceName,
    });

    it('groups the lines by service, by name, with those for no service last', () => {
      expect(groups.map((group) => group.name)).toEqual([
        'Colocation',
        'compute.datumapis.com',
        'Networking',
        '',
      ]);
      expect(groups[0].lines.map((item) => item.key)).toEqual([
        'fee:v1-cabinet',
        'fee:colo-power',
        'fee:v1-trial',
      ]);
      // A service known only by its usage still has its group.
      expect(groups[1].lines.map((item) => item.key)).toEqual(['usage:v1-vcpu', 'usage:memory']);
    });

    it('has every line active since the start, a one-time fee billed', () => {
      expect(line(groups, 'fee:v1-cabinet')).toMatchObject({ status: 'active', amount: 2400 });
      expect(day(line(groups, 'fee:v1-cabinet')?.since)).toBe('2026-11-12');
      expect(line(groups, 'usage:memory')).toMatchObject({ status: 'active', change: undefined });
      expect(line(groups, 'fee:v1-install')).toMatchObject({ status: 'billed' });
      expect(groups[3].lines.map((item) => item.key)).toEqual(['fee:v1-install']);
    });

    it('says when a line with an end stops', () => {
      expect(day(line(groups, 'fee:v1-trial')?.endsAt)).toBe('2026-12-12');
    });

    it("totals each service's fees still running", () => {
      expect(groups[0].recurring.monthly).toBe(2400 + 1700 + 90);
      expect(groups[2].recurring.monthly).toBe(2694 + 500);
    });
  });

  it('has every line starting before the contract starts', () => {
    const now = new Date('2026-11-01T10:00:00Z');
    const groups = buildServiceGroups({
      view: buildContractView({
        startsAt,
        started: false,
        fees: getContractFees(v1),
        billsUsage: true,
        now,
      }),
      usageRates: contractUsageRates(v1, listPricings),
      startsAt,
      started: false,
      now,
      serviceName,
    });
    const lines = groups.flatMap((group) => group.lines);
    expect(lines.every((item) => item.status === 'starting')).toBe(true);
    expect(lines.every((item) => day(item.statusAt) === '2026-11-12' && !item.since)).toBe(true);
  });

  describe("for a change of fees that's waiting", () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const contractOffers = [v1, v2];
    const feesVersion = contractFeesVersion({
      contract: pendingContract,
      offerName: 'contract-v2',
      contractOffers,
      now,
    });
    const view = buildContractView({
      startsAt,
      started: true,
      fees: getContractFees(v2),
      billsUsage: true,
      version: feesVersion,
      now,
    });
    const usageRates = contractUsageRates(v2, listPricings);
    const versions = contractVersions({
      contract: pendingContract,
      offerName: 'contract-v2',
      contractOffers,
    });
    const groups = buildServiceGroups({
      view,
      usageRates,
      startsAt,
      started: true,
      changes: contractServiceChanges({ versions, listPricings, startsAt }),
      now,
      serviceName,
    });

    it('keeps a line that carries on active, since it began', () => {
      expect(line(groups, 'fee:colo-power')).toMatchObject({ status: 'active', change: undefined });
      expect(day(line(groups, 'fee:colo-power')?.since)).toBe('2026-11-12');
    });

    it('marks a new price on a line that carries on, with the date and what it was', () => {
      const cabinet = line(groups, 'fee:v1-cabinet');
      expect(cabinet).toMatchObject({ status: 'active', amount: 3600 });
      expect(cabinet?.change).toMatchObject({ kind: 'price' });
      expect(day(cabinet?.change?.at)).toBe('2026-12-12');
      expect(cabinet?.change?.previousFee).toMatchObject({ quantity: 2 });
      expect(line(groups, 'usage:v2-vcpu')?.change).toMatchObject({ kind: 'price' });
    });

    it('has a line the change adds starting on its date', () => {
      const added = line(groups, 'fee:v2-cross-connect');
      expect(added?.status).toBe('starting');
      expect(added?.since).toBeUndefined();
      expect(added?.change).toBeUndefined();
      expect(day(added?.statusAt)).toBe('2026-12-12');
      expect(line(groups, 'usage:egress')?.status).toBe('starting');
    });

    it('lists a line the change drops as active until then', () => {
      const dropped = line(groups, 'fee:v1-legacy');
      expect(dropped).toMatchObject({ status: 'active', amount: 500 });
      expect(dropped?.change).toMatchObject({ kind: 'ends' });
      expect(day(dropped?.endsAt)).toBe('2026-12-12');
      // And leaves it out of what the service comes to from then.
      const networking = groups.find((group) => group.name === 'Networking');
      expect(networking?.recurring.monthly).toBe(3000);
    });

    it("has every line starting on the change's date when the earlier version isn't known", () => {
      const unknown = buildServiceGroups({
        view,
        usageRates,
        startsAt,
        started: true,
        now,
        serviceName,
      });
      const lines = unknown.flatMap((group) => group.lines);
      expect(lines.map((item) => item.key)).not.toContain('fee:v1-legacy');
      expect(lines.every((item) => item.status === 'starting')).toBe(true);
      expect(lines.every((item) => day(item.statusAt) === '2026-12-12')).toBe(true);
      expect(lines.every((item) => !item.change)).toBe(true);
    });

    it('drops the dropped line, and keeps the marks, once the change has taken effect', () => {
      const later = new Date('2027-01-20T00:00:00Z');
      const made = { startsAt, started: true };
      const after = buildServiceGroups({
        view: buildContractView({
          startsAt,
          started: true,
          fees: getContractFees(v2),
          billsUsage: true,
          version: contractFeesVersion({
            contract: made,
            offerName: 'contract-v2',
            contractOffers,
            now: later,
          }),
          now: later,
        }),
        usageRates,
        startsAt,
        started: true,
        changes: contractServiceChanges({
          versions: contractVersions({ contract: made, offerName: 'contract-v2', contractOffers }),
          listPricings,
          startsAt,
        }),
        now: later,
        serviceName,
      });
      expect(line(after, 'fee:v1-legacy')).toBeUndefined();
      expect(line(after, 'fee:v2-cross-connect')).toMatchObject({ status: 'active' });
      expect(day(line(after, 'fee:v2-cross-connect')?.since)).toBe('2026-12-12');
      expect(line(after, 'fee:v1-cabinet')?.change).toMatchObject({ kind: 'price' });
      expect(after.flatMap((group) => group.lines).every(isOpenServiceLine)).toBe(true);
    });
  });

  it('ends the usage rates with a contract that has stopped', () => {
    const now = new Date('2027-12-04T10:00:00Z');
    const stop = utc('2027-11-12');
    const groups = buildServiceGroups({
      view: buildContractView({
        startsAt,
        started: true,
        fees: [],
        billsUsage: true,
        now,
      }),
      usageRates: contractUsageRates(v1, listPricings),
      startsAt,
      started: true,
      stop,
      now,
      serviceName,
    });
    expect(groups[0].lines[0]).toMatchObject({ status: 'ended' });
    expect(day(groups[0].lines[0].statusAt)).toBe('2027-11-12');
  });
});
