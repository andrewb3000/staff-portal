import { createBillingTools } from './billing-tools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { datumGet, datumPost } = vi.hoisted(() => ({ datumGet: vi.fn(), datumPost: vi.fn() }));

vi.mock('./api-helpers', () => ({ datumGet, datumPost }));
// Usage is read through the server's own client, which these tests don't reach.
vi.mock('@/modules/billing/usage.server', () => ({ loadOrgUsageDashboard: vi.fn() }));

const ORG = '/apis/resourcemanager.miloapis.com/v1alpha1/organizations/org-acme/control-plane';
const ORG_BILLING = `${ORG}/apis/billing.miloapis.com/v1alpha1/namespaces/organization-org-acme`;
const BILLING = '/apis/billing.miloapis.com/v1alpha1';

const notFound = { error: 'API 404: not found', status: 404 };
const forbidden = { error: 'API 403: forbidden', status: 403 };

/**
 * Answers each GET from the first route whose key the path starts with, with
 * its query string dropped: a path nobody set up is a 404, as from the API.
 */
const serve = (routes: Record<string, unknown>) => {
  datumGet.mockImplementation(async (path: string) => {
    const [bare] = path.split('?');
    const match = Object.keys(routes).find((route) => bare === route);
    return match ? routes[match] : notFound;
  });
};

const paths = () => datumGet.mock.calls.map(([path]) => path as string);

const options = { toolCallId: 'call-1', messages: [], context: {} };

/** Runs a tool as the assistant would, with its input's defaults applied. */
const run = async (name: keyof ReturnType<typeof createBillingTools>, input: object) => {
  const tools = createBillingTools({ accessToken: 'token' });
  const tool = tools[name] as unknown as {
    inputSchema: { parse: (value: unknown) => unknown };
    execute: (input: unknown, options: unknown) => Promise<any>;
  };
  return tool.execute(tool.inputSchema.parse(input), options);
};

const account = (name = 'acme', status: Record<string, unknown> = {}) => ({
  metadata: { name, namespace: 'organization-org-acme' },
  spec: {
    currencyCode: 'USD',
    contactInfo: { email: 'a@example.com', businessName: 'Acme' },
    taxIds: [{ type: 'eu_vat', value: 'DE123456789' }],
  },
  status: {
    phase: 'Ready',
    conditions: [{ type: 'PaymentReady', status: 'True', reason: 'InvoiceTerms' }],
    ...status,
  },
});

const contractEntitlement = {
  metadata: { name: 'acme-contract' },
  spec: {
    billingAccountRef: { name: 'acme' },
    offerRef: { name: 'contract-acme-1' },
    contract: { startsAt: '2026-11-03T00:00:00Z' },
  },
};

const contractOffer = {
  metadata: { name: 'contract-acme-1' },
  spec: {
    launchStage: 'GA',
    chargeTypes: ['Recurring'],
    servicePricings: [
      {
        name: 'fee-1',
        billingTiming: 'InAdvance',
        spec: {
          chargeType: 'Recurring',
          currency: 'USD',
          displayName: 'Cabinet',
          amount: '1000.00',
          interval: 'monthly',
        },
      },
    ],
  },
};

beforeEach(() => {
  datumGet.mockReset();
  datumPost.mockReset();
  // The tools read the clock: a contract's schedule and what's overdue depend on it.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getBillingAccount', () => {
  it("reports what needs attention from the account's own invoices and cards", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingaccountbindings`]: { items: [] },
      [`${ORG_BILLING}/paymentmethods`]: { items: [] },
      [`${ORG_BILLING}/billingentitlements`]: { items: [contractEntitlement] },
      [`${ORG_BILLING}/invoices`]: {
        items: [
          {
            metadata: { name: 'acme-i1' },
            spec: { billingAccountRef: { name: 'acme' } },
            status: { phase: 'PastDue', amountDue: '120.00', dueDate: '2026-11-10T00:00:00Z' },
          },
          // Another account's invoice in the same organization.
          {
            metadata: { name: 'other-i1' },
            spec: { billingAccountRef: { name: 'other' } },
            status: { phase: 'PastDue', amountDue: '999.00', dueDate: '2026-01-01T00:00:00Z' },
          },
        ],
      },
      [`${BILLING}/offers/contract-acme-1`]: contractOffer,
    });
    const result = await run('getBillingAccount', {
      orgName: 'organizations/org-acme',
      billingAccountName: 'acme',
    });
    expect(result.offer.contract).toMatchObject({
      startsAt: '2026-11-03T00:00:00Z',
      billingDay: 3,
      billingDayBasis: 'StartDate',
    });
    expect(result.attention.issues).toMatchObject([
      { key: 'invoicePastDue', invoiceCount: 1, amount: 120, maxDaysOverdue: 10 },
    ]);
    expect(result.attention.notChecked).toEqual(['usageSpike']);
  });

  it("doesn't pass the checks of a list it couldn't read", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingaccountbindings`]: { items: [] },
      [`${ORG_BILLING}/paymentmethods`]: { items: [] },
      [`${ORG_BILLING}/billingentitlements`]: { items: [] },
      [`${ORG_BILLING}/invoices`]: forbidden,
    });
    const result = await run('getBillingAccount', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.attention.notChecked).toEqual(
      expect.arrayContaining(['invoicePastDue', 'invoiceUnusual'])
    );
    // The entitlements were read, and there is none: that check did run.
    expect(result.attention.issues).toEqual([{ key: 'offer', severity: 'warning' }]);
  });
});

describe('getBillingAccount on an organization with more records than one page', () => {
  const cardPayer = account('acme', {
    conditions: [{ type: 'PaymentReady', status: 'True', reason: 'PaymentMethodReady' }],
  });
  const routes = (cont: string) => ({
    [`${ORG_BILLING}/billingaccounts/acme`]: cardPayer,
    [`${ORG_BILLING}/billingaccountbindings`]: { items: [] },
    [`${ORG_BILLING}/paymentmethods`]: { items: [], metadata: { continue: cont } },
    [`${ORG_BILLING}/billingentitlements`]: { items: [], metadata: { continue: cont } },
    [`${ORG_BILLING}/invoices`]: { items: [] },
  });

  it("doesn't report a card or an offer as missing from a page that wasn't the whole list", async () => {
    serve(routes('more'));
    const result = await run('getBillingAccount', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.attention.issues).toEqual([]);
    expect(result.attention.notChecked).toEqual(
      expect.arrayContaining(['paymentMethod', 'cardExpiry', 'offer'])
    );
  });

  it('reports them missing when the page was the whole list', async () => {
    serve(routes(''));
    const result = await run('getBillingAccount', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.attention.issues.map((issue: { key: string }) => issue.key)).toEqual([
      'paymentMethod',
      'offer',
    ]);
  });
});

describe('getBillingAccountContract', () => {
  const selector = encodeURIComponent(
    'billing.miloapis.com/contract-billing-account=acme,billing.miloapis.com/contract-organization=org-acme'
  );

  it('returns the contract with its fees and schedule, and no draft', async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingentitlements`]: { items: [contractEntitlement] },
      // Its published contract Offer carries the labels too, and isn't a draft.
      [`${BILLING}/offers`]: {
        items: [
          {
            ...contractOffer,
            metadata: {
              name: 'contract-acme-1',
              labels: { 'billing.miloapis.com/contract-billing-account': 'acme' },
            },
          },
        ],
      },
      [`${BILLING}/offers/contract-acme-1`]: contractOffer,
    });
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(paths()).toContain(`${BILLING}/offers?labelSelector=${selector}&limit=500`);
    // Prices are only read for a draft.
    expect(paths().some((path) => path.includes('servicepricings'))).toBe(false);
    expect(result).toMatchObject({
      orgName: 'org-acme',
      billingAccountName: 'acme',
      displayName: 'Acme',
      offer: { name: 'contract-acme-1', url: '/admin/offers/contract-acme-1' },
      contract: {
        startsAt: '2026-11-03T00:00:00Z',
        billingDay: 3,
        usageBilled: false,
        recurring: { monthly: 1000 },
        fees: [{ name: 'Cabinet', total: 1000, billingTiming: 'InAdvance' }],
      },
      draft: null,
      url: '/customers/billing-accounts/org-acme/acme',
      editUrl: '/customers/billing-accounts/org-acme/acme/contract/edit',
    });
    // In advance, so the next month is invoiced on the next billing date.
    expect(result.contract.upcomingInvoices[0]).toMatchObject({ date: '2026-12-03', total: 1000 });
    expect(result).not.toHaveProperty('draftError');
    expect(result).not.toHaveProperty('offerError');
    expect(result).not.toHaveProperty('contractError');
  });

  it("says the fees couldn't be read when the contract's offer can't be", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingentitlements`]: { items: [contractEntitlement] },
      [`${BILLING}/offers`]: { items: [] },
      [`${BILLING}/offers/contract-acme-1`]: forbidden,
    });
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    // The contract is there, with its dates; what it charges isn't known.
    expect(result.contract).toMatchObject({
      startsAt: '2026-11-03T00:00:00Z',
      billingDay: 3,
      fees: null,
      upcomingInvoices: null,
      otherUpcomingInvoices: null,
    });
    expect(result.offer).toMatchObject({ name: 'contract-acme-1' });
    expect(result.offerError).toBe(
      "Couldn't read the offer contract-acme-1, so the fees and upcoming invoices aren't known: API 403: forbidden"
    );
  });

  it("reads a draft's fees from its pricings, for an account with no contract yet", async () => {
    const draft = (name: string, creationTimestamp: string) => ({
      metadata: {
        name,
        creationTimestamp,
        labels: { 'billing.miloapis.com/contract-billing-account': 'acme' },
        annotations: { 'billing.miloapis.com/contract-starts-at': '2027-01-01T00:00:00Z' },
      },
      spec: {
        launchStage: 'Draft',
        chargeTypes: ['Recurring'],
        servicePricingRefs: [{ name: 'fee-draft', namespace: 'milo-system', quantity: 3 }],
      },
    });
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingentitlements`]: { items: [] },
      [`${BILLING}/offers`]: {
        items: [
          draft('older-draft', '2026-11-01T00:00:00Z'),
          draft('newer-draft', '2026-11-10T00:00:00Z'),
        ],
      },
      [`${BILLING}/namespaces/milo-system/servicepricings`]: {
        items: [
          {
            metadata: { name: 'fee-draft' },
            spec: {
              chargeType: 'Recurring',
              currency: 'USD',
              displayName: 'Rack',
              amount: '500.00',
              interval: 'monthly',
            },
          },
        ],
      },
    });
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.offer).toBeNull();
    expect(result.contract).toBeNull();
    expect(result.draft).toMatchObject({
      name: 'newer-draft',
      kind: 'NewContract',
      startsAt: '2027-01-01T00:00:00.000Z',
      publishProblem: null,
      recurring: { monthly: 1500 },
      fees: [{ name: 'Rack', quantity: 3, total: 1500 }],
    });
  });

  it("says so when it couldn't check for a draft", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingentitlements`]: { items: [] },
      [`${BILLING}/offers`]: forbidden,
    });
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.draft).toBeNull();
    expect(result.draftError).toContain('403');
  });

  it("doesn't say there is no contract when the entitlements weren't all read", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/billingentitlements`]: { items: [], metadata: { continue: 'more' } },
      [`${BILLING}/offers`]: { items: [] },
    });
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result.contract).toBeNull();
    expect(result.contractError).toContain("isn't known");
  });

  it('fails when the account is not there', async () => {
    serve({});
    const result = await run('getBillingAccountContract', {
      orgName: 'org-acme',
      billingAccountName: 'nope',
    });
    expect(result).toEqual(notFound);
  });
});

describe('listBillingAccountCharges', () => {
  const charge = (name: string, accountName: string) => ({
    metadata: { name, creationTimestamp: '2026-11-18T10:00:00Z' },
    spec: {
      billingAccountRef: { name: accountName },
      description: 'Install',
      quantity: '1',
      unitAmount: '100.00',
      invoice: 'NextInvoice',
    },
    status: { phase: 'Scheduled' },
  });

  it("lists only the account's charges, and whether it takes more", async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account('acme', {
        conditions: [{ type: 'InvoiceWriterReady', status: 'True' }],
      }),
      [`${ORG_BILLING}/charges`]: {
        items: [
          charge('mine', 'acme'),
          charge('theirs', 'other'),
          { ...charge('going', 'acme'), metadata: { name: 'going', deletionTimestamp: 'x' } },
        ],
      },
      // Milo answers 403 for a resource it doesn't serve yet: no drafts.
      [`${ORG_BILLING}/chargedrafts`]: forbidden,
      [`${ORG_BILLING}/invoices`]: { items: [] },
    });
    const result = await run('listBillingAccountCharges', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result).toMatchObject({
      served: true,
      acceptsCharges: true,
      chargeCount: 1,
      charges: [{ name: 'mine', state: 'NextInvoice', removable: true, amount: '100.00' }],
      drafts: [],
      truncatedList: false,
      url: '/customers/billing-accounts/org-acme/acme',
    });
  });

  it("says charges aren't there when the API doesn't serve them", async () => {
    serve({ [`${ORG_BILLING}/billingaccounts/acme`]: account() });
    const result = await run('listBillingAccountCharges', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result).toMatchObject({ served: false });
    expect(result).not.toHaveProperty('charges');
  });

  it('passes on any other failure', async () => {
    serve({
      [`${ORG_BILLING}/billingaccounts/acme`]: account(),
      [`${ORG_BILLING}/charges`]: forbidden,
    });
    const result = await run('listBillingAccountCharges', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result).toEqual(forbidden);
  });
});

describe('getBillingAccountCredits', () => {
  const grant = (name: string, accountName: string) => ({
    metadata: { name, creationTimestamp: '2026-10-01T00:00:00Z' },
    spec: {
      billingAccountRef: { name: accountName },
      amount: '100.00',
      currency: 'USD',
      reason: 'Goodwill',
      description: 'Outage on Oct 1',
      voided: false,
    },
    status: { phase: 'Active' },
  });
  const balancePath = `${ORG}/apis/usage.billing.miloapis.com/v1alpha1/namespaces/organization-org-acme/billingaccountbalances/acme`;

  it("lists the grants without what's left when the balance isn't served", async () => {
    serve({
      [`${ORG_BILLING}/creditgrants`]: { items: [grant('goodwill', 'acme'), grant('x', 'other')] },
    });
    const result = await run('getBillingAccountCredits', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(paths()).toContain(balancePath);
    expect(result.balance).toBeNull();
    expect(result.balanceError).toContain("isn't served");
    expect(result).toMatchObject({
      grantCount: 1,
      grants: [{ name: 'goodwill', reason: 'Goodwill', remaining: null }],
    });
  });

  it("joins the balance's ledger to the grants when it is served", async () => {
    serve({
      [`${ORG_BILLING}/creditgrants`]: { items: [grant('goodwill', 'acme')] },
      [balancePath]: {
        status: {
          currency: 'USD',
          balance: { creditRemaining: '60.00', amountOwed: '0.00' },
          forecast: { estimatedSpend: '10.00', estimatedAmountDue: '0.00' },
          grants: [{ name: 'goodwill', amount: '100.00', used: '40.00', remaining: '60.00' }],
        },
      },
    });
    const result = await run('getBillingAccountCredits', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result).not.toHaveProperty('balanceError');
    expect(result.balance).toMatchObject({
      creditRemaining: '60.00',
      amountOwed: '0.00',
      forecast: { estimatedSpend: '10.00' },
    });
    expect(result.grants[0]).toMatchObject({ used: '40.00', remaining: '60.00' });
  });

  it('fails only when neither could be read', async () => {
    serve({ [`${ORG_BILLING}/creditgrants`]: forbidden });
    const result = await run('getBillingAccountCredits', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
    });
    expect(result).toEqual(forbidden);
  });
});

describe('getBillingActivity', () => {
  it("asks the organization's control plane for billing's activity, as the Activity page does", async () => {
    datumPost.mockResolvedValue({
      status: {
        continue: 'next-page',
        results: [
          {
            metadata: { creationTimestamp: '2026-11-19T14:02:00Z' },
            spec: {
              summary: 'Invoice 1042-0003 was paid',
              changeSource: 'system',
              actor: { type: 'controller', name: 'stripe-provider' },
              resource: { kind: 'Invoice', name: 'acme-2026-10-abc' },
            },
          },
        ],
      },
    });
    const result = await run('getBillingActivity', {
      orgName: 'org-acme',
      billingAccountName: 'acme',
      cursor: 'page-2',
    });
    expect(datumPost).toHaveBeenCalledWith(
      `${ORG}/apis/activity.miloapis.com/v1alpha1/activityqueries`,
      {
        apiVersion: 'activity.miloapis.com/v1alpha1',
        kind: 'ActivityQuery',
        spec: {
          startTime: 'now-30d',
          endTime: 'now',
          limit: 25,
          filter:
            'spec.resource.apiGroup == "billing.miloapis.com" && spec.resource.namespace == "organization-org-acme"',
          continue: 'page-2',
        },
      },
      'token'
    );
    expect(result).toEqual({
      window: '30d',
      scope: 'organization',
      activities: [
        {
          time: '2026-11-19T14:02:00Z',
          summary: 'Invoice 1042-0003 was paid',
          actor: 'stripe-provider',
          source: 'system',
          kind: 'Invoice',
          name: 'acme-2026-10-abc',
        },
      ],
      hasMore: true,
      cursor: 'next-page',
      url: '/customers/billing-accounts/org-acme/acme/activity',
    });
  });

  it("links to the organization's activity without an account, and passes on a failure", async () => {
    datumPost.mockResolvedValueOnce({ status: { results: [] } });
    const empty = await run('getBillingActivity', { orgName: 'org-acme' });
    expect(empty).toMatchObject({
      activities: [],
      hasMore: false,
      url: '/customers/organizations/org-acme/activity',
    });
    expect(empty).not.toHaveProperty('cursor');

    datumPost.mockResolvedValueOnce(forbidden);
    expect(await run('getBillingActivity', { orgName: 'org-acme' })).toEqual(forbidden);
  });
});

describe('fleet tools', () => {
  const page = (items: unknown[], cont = '') => ({ items, metadata: { continue: cont } });

  it('lists contracts needing a decision from every billing account', async () => {
    serve({
      [`${BILLING}/billingaccounts`]: page([
        account('payg'),
        account('rolling', {
          conditions: [
            { type: 'ContractRenewalDue', status: 'True', reason: 'MonthToMonth', message: 'm' },
          ],
          contract: {
            startsAt: '2025-01-15T00:00:00Z',
            billingDayOfMonth: 15,
            term: { months: 12, atEnd: 'MonthToMonth', phase: 'MonthToMonth' },
          },
        }),
      ]),
    });
    const result = await run('listContracts', {});
    expect(result).toMatchObject({
      contractCount: 1,
      dueCount: 1,
      withinDays: 90,
      contracts: [{ billingAccountName: 'rolling', dueReasons: ['MonthToMonth'] }],
      truncatedList: false,
    });
  });

  it('checks every account, and says which lists stopped early', async () => {
    datumGet.mockImplementation(async (path: string) => {
      if (path.startsWith(`${BILLING}/billingaccounts`)) {
        return page([account('acme', { linkedProjectsCount: 2 })]);
      }
      // The invoice list never ends, so the walk stops at its page limit.
      if (path.startsWith(`${BILLING}/invoices`)) return page([], 'more');
      if (path.startsWith(`${BILLING}/paymentmethods`)) return page([]);
      return forbidden;
    });
    const result = await run('listBillingAccountsNeedingAttention', {});
    expect(result).toMatchObject({
      checkedAccounts: 1,
      flaggedAccounts: 0,
      minSeverity: 'warning',
      invoicesComplete: false,
      truncatedLists: ['invoices'],
    });
    // Entitlements couldn't be read, so the offer check didn't run.
    expect(result.notChecked).toMatchObject({ offer: 1 });
  });

  describe('an account whose card and offer are on a page that was never read', () => {
    const owing = {
      metadata: { name: 'acme-i1', namespace: 'organization-org-acme' },
      spec: { billingAccountRef: { name: 'acme' } },
      status: { phase: 'PastDue', amountDue: '50.00', dueDate: '2026-11-10T00:00:00Z' },
    };
    // Pays by card and funds a project, so a missing card would be an error.
    const cardPayer = {
      ...account('acme', {
        linkedProjectsCount: 1,
        conditions: [{ type: 'PaymentReady', status: 'True', reason: 'PaymentMethodReady' }],
      }),
    };
    const lists = (cont: string) => async (path: string) => {
      if (path.startsWith(`${BILLING}/billingaccounts`)) return page([cardPayer]);
      if (path.startsWith(`${BILLING}/invoices`)) return page([owing]);
      // Neither list holds a record for the account.
      if (path.startsWith(`${BILLING}/paymentmethods`)) return page([], cont);
      if (path.startsWith(`${BILLING}/billingentitlements`)) return page([], cont);
      return notFound;
    };

    it("isn't reported as having no card or no offer when the lists stopped early", async () => {
      // Every page hands back a token for another, so the walk stops at its limit.
      datumGet.mockImplementation(lists('more'));
      const result = await run('listBillingAccountsNeedingAttention', {});
      expect(result.truncatedLists).toEqual(['paymentMethods', 'entitlements']);
      expect(result.accounts).toHaveLength(1);
      expect(result.accounts[0].issues.map((issue: { key: string }) => issue.key)).toEqual([
        'invoicePastDue',
      ]);
      expect(result.accounts[0].notChecked).toEqual([
        'paymentMethod',
        'cardExpiry',
        'usageSpike',
        'offer',
      ]);
      expect(result.notChecked).toEqual({
        paymentMethod: 1,
        cardExpiry: 1,
        usageSpike: 1,
        offer: 1,
      });
    });

    it('is reported as having neither when the lists were read to their end', async () => {
      datumGet.mockImplementation(lists(''));
      const result = await run('listBillingAccountsNeedingAttention', {});
      expect(result.truncatedLists).toEqual([]);
      expect(result.accounts[0].issues.map((issue: { key: string }) => issue.key)).toEqual([
        'invoicePastDue',
        'paymentMethod',
        'offer',
      ]);
      expect(result.accounts[0].notChecked).toEqual(['usageSpike']);
    });
  });

  it('says when one page was not every billing account or application', async () => {
    serve({
      [`${BILLING}/billingaccounts`]: page([account('acme', { linkedProjectsCount: 3 })], 'more'),
      [`${BILLING}/billingarrangementapplications`]: page([], 'more'),
    });
    const accounts = await run('listBillingAccounts', {});
    expect(accounts.truncatedList).toBe(true);
    // Billing's own count, not zero for want of reading the bindings.
    expect(accounts.accounts[0]).toMatchObject({ name: 'acme', linkedProjectCount: 3 });
    expect((await run('listPaymentTermsApplications', {})).truncatedList).toBe(true);

    serve({
      [`${BILLING}/billingaccounts`]: page([account()]),
      [`${BILLING}/billingarrangementapplications`]: page([]),
    });
    expect((await run('listBillingAccounts', {})).truncatedList).toBe(false);
    expect((await run('listPaymentTermsApplications', {})).truncatedList).toBe(false);
  });

  it('fails when a list it depends on fails', async () => {
    serve({ [`${BILLING}/billingaccounts`]: page([]) });
    expect(await run('listBillingAccountsNeedingAttention', {})).toEqual(notFound);
  });
});

describe('findBillingAccounts', () => {
  const platformAccount = (
    name: string,
    org: string,
    contactInfo: Record<string, string>,
    displayName?: string
  ) => ({
    metadata: {
      name,
      namespace: `organization-${org}`,
      ...(displayName ? { annotations: { 'kubernetes.io/display-name': displayName } } : {}),
    },
    spec: { currencyCode: 'USD', contactInfo },
    status: { phase: 'Ready', linkedProjectsCount: 2 },
  });

  const accounts = [
    platformAccount('globex-main', 'org-globex', {
      email: 'ap@globex.test',
      businessName: 'Globex',
    }),
    platformAccount('ba-7f2k', 'org-acme', { email: 'billing@acme.test', businessName: 'Acme' }),
    platformAccount('ba-9z1q', 'org-acme-labs', {
      email: 'labs@example.test',
      businessName: 'Acme Labs Inc',
    }),
    platformAccount('ba-0001', 'org-initech', {
      email: 'pay@initech.test',
      businessName: 'Initech',
    }),
  ];

  it('matches business names and contact emails, exact matches first', async () => {
    serve({ [`${BILLING}/billingaccounts`]: { items: accounts, metadata: {} } });
    datumPost.mockResolvedValue({ status: { results: [] } });

    const result = await run('findBillingAccounts', { query: 'acme' });

    expect(result.results.map((r: any) => r.name)).toEqual(['ba-7f2k', 'ba-9z1q']);
    expect(result.results[0]).toMatchObject({
      orgName: 'org-acme',
      businessName: 'Acme',
      contactEmail: 'billing@acme.test',
      // The display name falls back to the business name.
      matchedOn: ['displayName', 'businessName', 'contactEmail'],
      url: '/customers/billing-accounts/org-acme/ba-7f2k',
      orgUrl: '/customers/organizations/org-acme',
    });
    expect(result.truncatedList).toBe(false);
  });

  it("finds an account by its organization's display name", async () => {
    serve({ [`${BILLING}/billingaccounts`]: { items: accounts, metadata: {} } });
    datumPost.mockResolvedValue({
      status: {
        results: [
          {
            resource: {
              metadata: {
                name: 'org-initech',
                annotations: { 'kubernetes.io/display-name': 'Initrode Holdings' },
              },
            },
          },
        ],
      },
    });

    const result = await run('findBillingAccounts', { query: 'Initrode' });

    expect(result.results).toEqual([
      expect.objectContaining({
        name: 'ba-0001',
        orgDisplayName: 'Initrode Holdings',
        matchedOn: ['organization'],
      }),
    ]);
  });

  it('still matches account fields when the organization search fails', async () => {
    serve({ [`${BILLING}/billingaccounts`]: { items: accounts, metadata: {} } });
    datumPost.mockResolvedValue({ error: 'API 503: unavailable' });

    const result = await run('findBillingAccounts', { query: 'ap@globex.test' });

    expect(result.results.map((r: any) => r.name)).toEqual(['globex-main']);
    expect(result.organizationSearchError).toBe('API 503: unavailable');
  });

  it('passes a billing API error back to the assistant', async () => {
    serve({ [`${BILLING}/billingaccounts`]: forbidden });
    datumPost.mockResolvedValue({ status: { results: [] } });

    expect(await run('findBillingAccounts', { query: 'acme' })).toEqual(forbidden);
  });
});

describe('getOrganizationOverview', () => {
  const RM = '/apis/resourcemanager.miloapis.com/v1alpha1';
  const orgResource = {
    metadata: {
      name: 'org-acme',
      creationTimestamp: '2026-01-02T00:00:00Z',
      annotations: { 'kubernetes.io/display-name': 'Acme' },
    },
    spec: { type: 'Standard', contactInfo: { email: 'owner@acme.test', businessName: 'Acme Ltd' } },
    status: { conditions: [{ type: 'OnboardingComplete', status: 'True' }] },
  };

  const routes = (overrides: Record<string, unknown> = {}) => ({
    [`${RM}/organizations/org-acme`]: orgResource,
    [`${ORG}/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships`]: {
      items: [
        {
          spec: { userRef: { name: '111' }, roles: [{ name: 'owner' }] },
          status: { user: { email: 'casey@acme.test', givenName: 'Casey' } },
        },
      ],
    },
    [`${ORG}/apis/resourcemanager.miloapis.com/v1alpha1/projects`]: {
      items: [
        { metadata: { name: 'web', annotations: { 'kubernetes.io/display-name': 'Website' } } },
        { metadata: { name: 'lab' } },
      ],
    },
    [`${ORG_BILLING}/billingaccounts`]: { items: [account('acme')], metadata: {} },
    [`${ORG_BILLING}/billingaccountbindings`]: {
      items: [
        {
          spec: { projectRef: { name: 'web' }, billingAccountRef: { name: 'acme' } },
          status: { phase: 'Active' },
        },
      ],
      metadata: {},
    },
    [`${ORG_BILLING}/paymentmethods`]: { items: [], metadata: {} },
    [`${ORG_BILLING}/billingentitlements`]: { items: [contractEntitlement], metadata: {} },
    [`${ORG_BILLING}/invoices`]: { items: [], metadata: {} },
    [`${BILLING}/offers/contract-acme-1`]: contractOffer,
    ...overrides,
  });

  it('brings the organization, its people, projects, billing and activity together', async () => {
    serve(routes());
    datumPost.mockResolvedValue({
      status: {
        results: [
          {
            metadata: { creationTimestamp: '2026-11-19T10:00:00Z' },
            spec: {
              summary: 'Invoice INV-1 was paid',
              changeSource: 'system',
              actor: { name: 'billing' },
              resource: { kind: 'Invoice', name: 'inv-1' },
            },
          },
        ],
      },
    });

    const result = await run('getOrganizationOverview', { orgName: 'organizations/org-acme' });

    expect(result.organization).toMatchObject({
      name: 'org-acme',
      displayName: 'Acme',
      businessName: 'Acme Ltd',
      onboardingComplete: true,
      contactEmail: 'owner@acme.test',
      createdAt: '2026-01-02T00:00:00Z',
    });
    expect(result.members).toEqual({
      items: [expect.objectContaining({ userName: '111', email: 'casey@acme.test' })],
      moreMembers: 0,
    });
    expect(result.projects.items).toEqual([
      expect.objectContaining({ name: 'web', displayName: 'Website', billingAccountName: 'acme' }),
      expect.objectContaining({ name: 'lab', billingAccountName: null }),
    ]);
    expect(result.billing.accounts).toEqual([
      expect.objectContaining({
        name: 'acme',
        linkedProjectCount: 1,
        offer: expect.objectContaining({ offerName: 'contract-acme-1' }),
      }),
    ]);
    expect(result.needsAction).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'projectsWithoutBillingAccount', projects: ['lab'] }),
      ])
    );
    const [activityPath, activityBody] = datumPost.mock.calls[0];
    expect(activityPath).toBe(`${ORG}/apis/activity.miloapis.com/v1alpha1/activityqueries`);
    expect(activityBody.spec.startTime).toBe('now-7d');
    expect(result.billingActivity).toMatchObject({
      window: '7d',
      hasMore: false,
      activities: [expect.objectContaining({ summary: 'Invoice INV-1 was paid' })],
    });
    expect(result.url).toBe('/customers/organizations/org-acme');
  });

  it('reports a part it cannot read on that part and keeps the rest', async () => {
    serve(
      routes({
        [`${ORG_BILLING}/billingaccounts`]: forbidden,
        [`${ORG}/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships`]: forbidden,
      })
    );
    datumPost.mockResolvedValue({ error: 'API 500: activity down' });

    const result = await run('getOrganizationOverview', { orgName: 'org-acme' });

    expect(result.organization.name).toBe('org-acme');
    expect(result.members).toEqual({ error: forbidden.error });
    expect(result.billing).toEqual({ error: forbidden.error });
    expect(result.needsAction).toBeNull();
    expect(result.projects.items.map((p: any) => p.name)).toEqual(['web', 'lab']);
    expect(result.billingActivity).toEqual({ error: 'API 500: activity down' });
  });

  /** Serves each listed path from its pages, one per request, following the continue token. */
  const servePages = (paged: Record<string, unknown[]>) => {
    const base = routes() as Record<string, unknown>;
    datumGet.mockImplementation(async (path: string) => {
      const [bare, query = ''] = path.split('?');
      const pages = paged[bare];
      if (!pages) return base[bare] ?? notFound;
      const page = Number(new URLSearchParams(query).get('continue') ?? 0);
      return pages[Math.min(page, pages.length - 1)];
    });
  };
  const serveBindingPages = (pages: unknown[]) =>
    servePages({ [`${ORG_BILLING}/billingaccountbindings`]: pages });

  /** Pages that never reach their end: `first` on page one, nothing after. */
  const endlessPages = (first: unknown[]) =>
    Array.from({ length: 20 }, (_, i) => ({
      items: i === 0 ? first : [],
      metadata: { continue: String(i + 1) },
    }));

  const bindingTo = (project: string) => ({
    spec: { projectRef: { name: project }, billingAccountRef: { name: 'acme' } },
    status: { phase: 'Active' },
  });

  it('reads every page of bindings before calling a project unfunded', async () => {
    serveBindingPages([
      { items: [bindingTo('web')], metadata: { continue: '1' } },
      { items: [bindingTo('lab')], metadata: {} },
    ]);
    datumPost.mockResolvedValue({ status: { results: [] } });

    const result = await run('getOrganizationOverview', { orgName: 'org-acme' });

    expect(paths()).toContain(`${ORG_BILLING}/billingaccountbindings?limit=500&continue=1`);
    expect(result.projects.items).toEqual([
      expect.objectContaining({ name: 'web', billingAccountName: 'acme' }),
      expect.objectContaining({ name: 'lab', billingAccountName: 'acme' }),
    ]);
    expect(result.billing.accounts[0].linkedProjectCount).toBe(2);
    expect(result.billing.unboundProjectCount).toBe(0);
    expect(result.needsAction.map((a: any) => a.key)).not.toContain(
      'projectsWithoutBillingAccount'
    );
    expect(result.truncatedLists).toEqual([]);
  });

  it('leaves funding unknown when the bindings never reach their end', async () => {
    serveBindingPages(endlessPages([bindingTo('web')]));
    datumPost.mockResolvedValue({ status: { results: [] } });

    const result = await run('getOrganizationOverview', { orgName: 'org-acme' });

    expect(result.projects.items).toEqual([
      expect.objectContaining({ name: 'web', billingAccountName: 'acme' }),
      expect.objectContaining({ name: 'lab', billingAccountName: undefined }),
    ]);
    expect(result.billing.unboundProjectCount).toBe(0);
    // The binding read names acme as funding web, but the total isn't known.
    expect(result.billing.accounts[0]).toMatchObject({ name: 'acme', linkedProjectCount: null });
    expect(result.billing.notChecked).toEqual(['projectBindings']);
    expect(result.needsAction.map((a: any) => a.key)).not.toContain(
      'projectsWithoutBillingAccount'
    );
    expect(result.truncatedLists).toEqual(['projectBindings']);
  });

  it('does not say the organization has no billing account when the accounts stopped early', async () => {
    servePages({
      [`${ORG_BILLING}/billingaccounts`]: endlessPages([account('old', { phase: 'Archived' })]),
      [`${ORG_BILLING}/billingaccountbindings`]: [{ items: [], metadata: {} }],
    });
    datumPost.mockResolvedValue({ status: { results: [] } });

    const result = await run('getOrganizationOverview', { orgName: 'org-acme' });

    expect(result.billing.accounts).toEqual([]);
    expect(result.needsAction.map((a: any) => a.key)).not.toContain('noBillingAccount');
    expect(result.billing.notChecked).toContain('billingAccounts');
    expect(result.truncatedLists).toEqual(['billingAccounts']);
  });

  it('fails when the organization does not exist', async () => {
    serve({});
    datumPost.mockResolvedValue({ status: { results: [] } });

    expect(await run('getOrganizationOverview', { orgName: 'org-nope' })).toEqual(notFound);
  });
});
