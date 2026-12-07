import { BillingAccountContractPage } from '@/features/billing';
import type { BillingAccount } from '@/features/billing/utils';
import { SUBNAV_W_EXPANDED } from '@/features/milo';
import { httpClient } from '@/modules/axios/axios.client';
import { AppProvider } from '@/providers/app.provider';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { client } from '@openapi/shared/client.gen';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mount } from 'cypress/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

// The page as staff see it on 4 December 2026, for an account three months
// into a 12-month contract. All of it is made up.
const NOW = new Date('2026-12-04T10:00:00Z');
const ORG = 'halcyon';
const ACCOUNT = 'halcyon-billing';
const OFFER = 'contract-halcyon-billing-20260826101500';

const fee = (
  name: string,
  displayName: string,
  amount: string,
  rest: Record<string, unknown> = {}
) => ({
  name,
  displayName,
  amount,
  currency: 'USD',
  chargeType: 'Recurring',
  interval: 'monthly',
  billingTiming: 'InAdvance',
  serviceRef: 'colo.datumapis.com',
  ...rest,
});

const fees = [
  fee('fee-install', 'Installation and setup', '2500.00', {
    chargeType: 'OneTime',
    interval: undefined,
    billingTiming: undefined,
    sku: 'SVC-INSTALL',
    serviceRef: undefined,
    // Installed over three days in the first week.
    servicePeriod: { start: '2026-09-02', end: '2026-09-04' },
  }),
  fee('fee-cabinet', 'Cabinet, 42U', '1200.00', {
    quantity: 2,
    pricingUnit: 'cabinet',
    sku: 'COLO-CAB-42U',
  }),
  fee('fee-power', 'Committed power', '170.00', {
    quantity: 10,
    pricingUnit: 'kW',
    sku: 'COLO-PWR-KW',
  }),
  fee('fee-xc', 'Cross connect, fiber', '300.00', {
    quantity: 4,
    pricingUnit: 'port',
    sku: 'COLO-XC-FBR',
  }),
  fee('fee-ipv4', 'Public IPv4 /28', '48.00', {
    pricingUnit: 'block',
    billingTiming: 'InArrears',
    sku: 'NET-IP4-28',
    serviceRef: 'networking.datumapis.com',
  }),
  fee('fee-support', 'Managed network support', '1500.00', {
    interval: 'quarterly',
    sku: 'SUP-NET-MGD',
    serviceRef: undefined,
  }),
  fee('fee-platform', 'Platform support', '6000.00', {
    interval: 'annual',
    sku: 'SUP-PLAT-STD',
    serviceRef: undefined,
  }),
  fee('fee-migration', 'Migration assistance', '400.00', {
    periods: 3,
    endsAt: '2026-12-01T00:00:00Z',
    sku: 'SVC-MIG-MO',
    serviceRef: undefined,
  }),
];

const account = (contract: boolean, currencyCode = 'USD'): BillingAccount =>
  ({
    apiVersion: 'billing.miloapis.com/v1alpha1',
    kind: 'BillingAccount',
    metadata: {
      name: ACCOUNT,
      namespace: `organization-${ORG}`,
      resourceVersion: '1',
      annotations: { 'kubernetes.io/display-name': 'Halcyon Robotics Billing' },
    },
    spec: {
      currencyCode,
      paymentTerms: { netDays: 30, invoiceDayOfMonth: 1, invoiceFrequency: 'Monthly' },
    },
    status: {
      phase: 'Ready',
      paymentArrangement: {
        name: 'terms',
        type: 'Invoice',
        invoice: { netDays: 30, creditLimit: '20000' },
      },
      ...(contract
        ? {
            discounts: [{ name: 'fee-ipv4', percentage: 10 }],
            contract: {
              startsAt: '2026-09-01T00:00:00Z',
              billingDay: 'StartDate',
              billingDayOfMonth: 1,
              usageBilled: true,
              fees,
              term: {
                phase: 'InTerm',
                atEnd: 'Renew',
                months: 12,
                renewMonths: 12,
                currentTermStartsAt: '2026-09-01T00:00:00Z',
                endsAt: '2027-09-01T00:00:00Z',
                renewalDueAt: '2027-06-03T00:00:00Z',
              },
            },
          }
        : {}),
    },
  }) as BillingAccount;

// A change of fees made after the contract started waits for the next
// billing date: openmeter-provider marks the entitlement until then.
const CHANGE_AT = '2027-01-01T00:00:00Z';

const entitlement = (contract: boolean, pendingChange = false) => ({
  metadata: {
    name: `${ACCOUNT}-default`,
    namespace: `organization-${ORG}`,
    creationTimestamp: '2026-06-10T14:22:00Z',
    ...(pendingChange
      ? {
          annotations: {
            'openmeter.miloapis.com/contractStartedAt': '2026-09-01T00:00:00Z',
            'openmeter.miloapis.com/offerChangeAt': CHANGE_AT,
          },
        }
      : {}),
  },
  ...(pendingChange
    ? {
        status: {
          conditions: [
            {
              type: 'OpenMeterSubscriptionSynced',
              status: 'True',
              reason: 'OfferChangeScheduled',
              message: 'changes to Offer at the end of its billing period, 2027-01-01',
              lastTransitionTime: '2026-12-02T09:00:00Z',
            },
          ],
        },
      }
    : {}),
  spec: {
    billingAccountRef: { name: ACCOUNT },
    offerRef: { name: contract ? OFFER : 'payg' },
    ...(contract
      ? { contract: { startsAt: '2026-09-01T00:00:00Z', billingDay: 'StartDate' } }
      : {}),
  },
});

type UsageRates = { flat: string } | { tiered: { upTo?: string; rate: string }[] };

// A usage price in the offer: the customer's own when based on a list one,
// otherwise the list price less the offer's 10%.
const usage = (
  name: string,
  displayName: string,
  serviceRef: string,
  unit: string,
  rates: UsageRates,
  basedOn?: string
) => ({
  name,
  ...(basedOn ? {} : { discount: { percentage: 10 } }),
  spec: {
    chargeType: 'Usage',
    currency: 'USD',
    displayName,
    serviceRef,
    pricingUnit: unit,
    rates: [rates],
    ...(basedOn ? { basedOn } : {}),
  },
});

const offer = {
  metadata: { name: OFFER, annotations: { 'kubernetes.io/display-name': 'Halcyon Robotics 2026' } },
  spec: {
    launchStage: 'GA',
    chargeTypes: ['OneTime', 'Recurring', 'Usage'],
    discount: { percentage: 10 },
    servicePricingRefs: [],
    servicePricings: [
      ...fees.map((item) => ({
        name: item.name,
        spec: {
          chargeType: item.chargeType,
          currency: 'USD',
          amount: item.amount,
          // One fee with a code, one that isn't taxed; the rest take the default.
          ...(item.name === 'fee-cabinet' ? { tax: { code: 'txcd_10103001' } } : {}),
          ...(item.name === 'fee-install' ? { tax: { taxable: false } } : {}),
        },
      })),
      usage(
        'contract-vcpu',
        'vCPU hours',
        'compute.datumapis.com',
        'hr',
        { flat: '0.036' },
        'vcpu'
      ),
      usage('memory', 'Memory', 'compute.datumapis.com', 'GB-hr', { flat: '0.005' }),
      // Tiered by volume: the first 100 GB free, then dearer bands.
      usage('egress', 'Network egress', 'networking.datumapis.com', 'GB', {
        tiered: [
          { upTo: '100', rate: '0' },
          { upTo: '10000', rate: '0.10' },
          { upTo: '100000', rate: '0.08' },
          { rate: '0.05' },
        ],
      }),
    ],
  },
};

// Issued on a billing date for the month starting then, to its last day.
const invoice = (name: string, number: string, created: string, periodEnd: string) => ({
  metadata: {
    name,
    creationTimestamp: created,
    annotations: { 'openmeter.miloapis.com/stripeInvoiceNumber': number },
  },
  spec: {
    billingAccountRef: { name: ACCOUNT },
    period: { start: `${created.slice(0, 10)}T00:00:00Z`, end: periodEnd },
  },
  status: {
    phase: 'Paid',
    total: '8343.20',
    currencyCode: 'USD',
    documentUri: `https://invoices.example/${number}`,
  },
});

const proxy = (data: unknown) => ({ statusCode: 200, body: { code: 'OK', path: '/x', data } });
const proxyList = (items: unknown[]) => proxy({ items });

/** A published version of the account's contract fees: each is an Offer of its own. */
const contractVersion = (name: string, created: string, servicePricings: unknown[] = []) => ({
  metadata: {
    name,
    creationTimestamp: created,
    labels: { 'billing.miloapis.com/contract-billing-account': ACCOUNT },
  },
  spec: {
    launchStage: 'GA',
    chargeTypes: ['OneTime', 'Recurring'],
    servicePricingRefs: servicePricings.map((snapshot) => ({
      name: (snapshot as { name: string }).name,
    })),
    servicePricings,
  },
});

// The version of the fees before the change: one cabinet, and the install.
const EARLIER_VERSION = [
  {
    name: 'fee-cabinet-v1',
    quantity: 1,
    spec: {
      chargeType: 'Recurring',
      currency: 'USD',
      amount: '1200.00',
      displayName: 'Cabinet, 42U',
      pricingUnit: 'cabinet',
      interval: 'monthly',
    },
  },
  {
    name: 'fee-install-v1',
    spec: {
      chargeType: 'OneTime',
      currency: 'USD',
      amount: '2500.00',
      displayName: 'Installation and setup',
    },
  },
];

// The offer an account without a contract is on: a platform fee, and usage.
const payg = {
  metadata: { name: 'payg', annotations: { 'kubernetes.io/display-name': 'Pay as you go' } },
  spec: {
    launchStage: 'GA',
    chargeTypes: ['Recurring', 'Usage'],
    servicePricingRefs: [{ name: 'platform-fee' }, { name: 'memory' }],
    servicePricings: [
      {
        name: 'platform-fee',
        spec: {
          chargeType: 'Recurring',
          currency: 'USD',
          amount: '25.00',
          displayName: 'Platform fee',
          interval: 'monthly',
        },
      },
      usage('memory', 'Memory', 'compute.datumapis.com', 'GB-hr', { flat: '0.005' }),
    ],
  },
};

const stubApi = ({
  contract = true,
  draft = false,
  pendingChange = false,
  currency = 'USD',
  offersFail = false,
} = {}) => {
  cy.intercept('GET', '**/billingaccounts/*', proxy(account(contract, currency)));
  cy.intercept('GET', '**/offers/payg*', proxy(payg));
  cy.intercept('GET', '**/serviceconfigurations/*', proxy({ spec: { defaultOffer: 'free' } }));
  cy.intercept('GET', '**/billingentitlements*', proxyList([entitlement(contract, pendingChange)]));
  cy.intercept('GET', `**/offers/${OFFER}*`, proxy(offer));
  // The account's contract offers: a draft is found here, and the versions
  // of its fees, which say whether they were changed after it started.
  cy.intercept(
    'GET',
    '**/offers?*',
    proxyList(
      pendingChange
        ? [
            contractVersion(
              'contract-halcyon-billing-20260826101400',
              '2026-08-26T10:14:00Z',
              EARLIER_VERSION
            ),
            contractVersion(OFFER, '2026-12-02T09:00:00Z'),
          ]
        : draft
          ? [
              {
                metadata: {
                  name: 'contract-halcyon-billing-20261202090000',
                  creationTimestamp: '2026-12-02T09:00:00Z',
                  labels: { 'billing.miloapis.com/contract-billing-account': ACCOUNT },
                },
                spec: { launchStage: 'Draft', chargeTypes: ['Recurring'], servicePricingRefs: [] },
              },
            ]
          : []
    )
  );
  // Registered last, so it wins: the account's contract offers can't be read.
  if (offersFail) {
    cy.intercept('GET', '**/offers?*', {
      statusCode: 500,
      body: { code: 'HTTP_ERROR', message: 'An unexpected error occurred' },
    });
  }
  cy.intercept(
    'GET',
    '**/invoices*',
    proxyList([
      invoice('inv-sep', '1042-0001', '2026-09-01T00:05:00Z', '2026-09-30T00:00:00Z'),
      invoice('inv-nov', '1042-0003', '2026-11-01T00:05:00Z', '2026-11-30T00:00:00Z'),
      invoice('inv-dec', '1042-0006', '2026-12-01T00:05:00Z', '2026-12-31T00:00:00Z'),
    ])
  );
  cy.intercept(
    'GET',
    '**/services*',
    proxyList([
      {
        metadata: { name: 'colo' },
        spec: { serviceName: 'colo.datumapis.com', displayName: 'Colocation' },
      },
      {
        metadata: { name: 'networking' },
        spec: { serviceName: 'networking.datumapis.com', displayName: 'Networking' },
      },
      {
        metadata: { name: 'compute' },
        spec: { serviceName: 'compute.datumapis.com', displayName: 'Compute' },
      },
    ])
  );
  cy.intercept(
    'GET',
    '**/servicepricings*',
    proxyList([
      {
        metadata: { name: 'vcpu' },
        spec: {
          chargeType: 'Usage',
          displayName: 'vCPU hours',
          pricingUnit: 'hr',
          rates: [{ flat: '0.04' }],
        },
      },
    ])
  );
};

// mainWidth: the width of the shell's <main>, as it is in a window of a given
// width once the rail has taken its share. Set, it doesn't depend on whether
// the browser's scrollbar takes room. Unset, it's the viewport's.
const mountPage = (contract = true, mainWidth?: number, currency = 'USD') => {
  client.setConfig({ axios: httpClient });
  const router = createMemoryRouter(
    [
      {
        id: 'root',
        path: '*',
        loader: () => ({ ENV: {} }),
        element: (
          // The shell's <main> is the container the page's layout queries.
          <main className="@container/main" style={mainWidth ? { width: mainWidth } : undefined}>
            <BillingAccountContractPage orgName={ORG} loaderAccount={account(contract, currency)} />
          </main>
        ),
      },
    ],
    { initialEntries: ['/'] }
  );
  return mount(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
          })
        }>
        <AppProvider user={{ metadata: { name: 'staff-1' }, spec: { email: 's@datum.net' } }}>
          <RouterProvider router={router} />
        </AppProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
};

/** The table row for a fee, by its name. */
const feeRow = (name: string) => cy.contains('td', name).parent('tr');

describe('BillingAccountContractPage', () => {
  beforeEach(() => {
    cy.viewport(1600, 1400);
    cy.clock(NOW.getTime(), ['Date']);
  });

  it('lays the contract out as a table, one row per fee', () => {
    stubApi();
    mountPage();

    cy.contains('h1', 'Halcyon Robotics Billing offer').should('contain.text', 'In term');
    cy.contains('a', 'Change services').should(
      'have.attr',
      'href',
      `/customers/billing-accounts/${ORG}/${ACCOUNT}/contract/edit`
    );

    // Just the fees and usage rates: no summary tiles, terms or upcoming invoices.
    cy.contains('Value of this term').should('not.exist');
    cy.contains('Upcoming invoices').should('not.exist');
    cy.contains('[data-slot="section-card"]', 'Terms').should('not.exist');
    // The recurring totals are on the fee group.
    cy.contains('$5,343.20 per month · $1,500.00 per quarter · $6,000.00 per year').should('exist');

    cy.contains('8 services · 6 active · bills on day 1 of each month').should('exist');
    // One version of the services, so nothing to pick between.
    cy.get('[aria-label="Offer version"]').should('not.exist');
    // Nothing on an unchanged offer is marked an estimate.
    cy.contains("≈ Estimated from the offer's schedule.").should('not.exist');
    // The tax code is in the Service column, not one of its own.
    cy.contains('th', 'Tax').should('not.exist');

    feeRow('Cabinet, 42U').within(() => {
      // Its own tax code follows the SKU and service, in mono.
      cy.contains('SKU COLO-CAB-42U · Colocation · Tax txcd_10103001').should('exist');
      cy.contains('span.font-mono', 'txcd_10103001').should('exist');
      // Quantity and price each have a column.
      cy.contains('td', /^2 cabinet$/).should('exist');
      cy.contains('td', '$1,200.00').should('exist');
      cy.contains('Monthly').should('exist');
      cy.contains('in advance').should('exist');
      cy.contains('Dec 1, 2026').should('exist');
      cy.contains('a', '1042-0006').should(
        'have.attr',
        'href',
        'https://invoices.example/1042-0006'
      );
      cy.contains('Jan 1, 2027').should('exist');
      cy.contains('for Jan 1 – Jan 31').should('exist');
      cy.contains('No end date').should('exist');
      cy.contains('$2,400.00').should('exist');
      cy.contains('per month').should('exist');
      cy.contains('Active').should('exist');
    });

    // In arrears, the next bill is for the month just gone, after its discount.
    feeRow('Public IPv4 /28').within(() => {
      cy.contains('10% off').should('exist');
      cy.contains('in arrears').should('exist');
      // No tax code of its own, so nothing is said: the default applies.
      cy.contains('SKU NET-IP4-28 · Networking').should('exist');
      cy.contains('Tax').should('not.exist');
      cy.contains('for Dec 1 – Dec 31').should('exist');
      cy.contains('$43.20').should('exist');
    });

    feeRow('Platform support').within(() => {
      cy.contains('Annually').should('exist');
      cy.contains('1042-0001').should('exist');
      cy.contains('for Sep 1, 2027 – Aug 31, 2028').should('exist');
    });

    feeRow('Migration assistance').within(() => {
      cy.contains('in advance, 3 months').should('exist');
      cy.contains('1042-0003').should('exist');
      cy.contains('No more renewals').should('exist');
      cy.contains('after 3 months').should('exist');
      cy.contains('Ended').should('exist');
    });

    feeRow('Installation and setup').within(() => {
      cy.contains('One time').should('exist');
      // Its supply date says more than when it's charged, which is in the title.
      cy.contains('span', 'Supplied Sep 2 – 4, 2026').should(
        'have.attr',
        'title',
        'Supply date Sep 2, 2026 – Sep 4, 2026 · at offer start'
      );
      cy.contains('SKU SVC-INSTALL · Not taxable').should('exist');
      cy.contains('one time').should('exist');
      cy.contains('Billed').should('exist');
    });

    // Under the table.
    cy.contains('tr', 'vCPU hours').should('contain.text', 'Own rate').and('contain.text', '$0.04');

    cy.viewport(1280, 1000);
    cy.screenshot('contract-page-1280', { capture: 'fullPage' });
    // Narrow, the tiles and cards stack and the table scrolls sideways.
    cy.viewport(640, 1000);
    cy.screenshot('contract-page-640', { capture: 'fullPage' });
  });

  /** The fees table's sideways scroller, and whether it has anything to scroll. */
  const feesScroller = () => cy.contains('th', 'Quantity').closest('.overflow-x-auto');
  const scrollsSideways = ($scroller: JQuery<HTMLElement>) =>
    $scroller[0].scrollWidth > $scroller[0].clientWidth;

  it('shows Amount and Status without scrolling sideways at 1440px with the rail open', () => {
    stubApi();
    cy.viewport(1440, 900);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED);

    feesScroller().should(($scroller) => {
      expect(scrollsSideways($scroller)).to.equal(false);
      const edge = $scroller[0].getBoundingClientRect().right;
      const right = (text: string) =>
        $scroller
          .find('th')
          .filter((_, th) => th.textContent?.trim() === text)[0]
          .getBoundingClientRect().right;
      expect(right('Amount')).to.be.at.most(edge);
      expect(right('Status')).to.be.at.most(edge);
    });
    // Once the services, invoices and offer have arrived.
    cy.contains('SKU COLO-CAB-42U · Colocation · Tax txcd_10103001').should('exist');
    cy.contains('a', '1042-0006').should('exist');
    cy.contains('tr', 'vCPU hours').should('contain.text', '$0.04');
    cy.screenshot('contract-page-1440-rail-open', { capture: 'fullPage' });
  });

  it('gives usage rates a full-width table under the fees, one line per meter', () => {
    stubApi();
    cy.viewport(1440, 1000);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED);

    const card = () => cy.contains('[data-slot="table-card"]', 'Usage rates');
    card().within(() => {
      cy.contains('3 meters, billed in arrears on top of the services').should('exist');
      ['Meter', 'Category', 'Unit', 'Customer rate', 'List rate', 'Difference'].forEach((title) =>
        cy.contains('th', title).should('exist')
      );
      // The customer's own rate, against the list one.
      cy.contains('tr', 'vCPU hours')
        .should('contain.text', 'Compute')
        .and('contain.text', 'hr')
        .and('contain.text', '$0.036')
        .and('contain.text', '$0.04')
        .and('contain.text', 'Own rate')
        .and('contain.text', '10% below list');
      // A list rate, less the offer's discount.
      cy.contains('tr', 'Memory')
        .should('contain.text', '$0.0045')
        .and('contain.text', '$0.005')
        .and('contain.text', '10% off');
      // A tiered price reads as its range, on one line.
      cy.contains('tr', 'Network egress')
        .should('contain.text', 'Networking')
        .and('contain.text', '$0–$0.09')
        .and('contain.text', '$0–$0.10')
        .and('contain.text', '4 tiers');
      // Nothing wraps, and nothing needs scrolling sideways at this width.
      cy.get('tbody tr').each(($row) => expect($row.height()).to.be.at.most(37));
      cy.get('.overflow-x-auto').should(($scroller) => {
        expect($scroller[0].scrollWidth).to.be.at.most($scroller[0].clientWidth);
      });

      // Its tiers are a click away.
      cy.contains('up to 100').should('not.exist');
      cy.get('button[aria-label="Show the rates for Network egress"]').click();
      cy.contains('li', 'up to 10,000 GB').should('contain.text', '$0.09');
      cy.contains('li', 'over 100,000 GB').should('contain.text', '$0.045');
    });

    // Under Fees, as wide as it.
    cy.contains('[data-slot="table-card"]', 'Services').then(($fees) => {
      card().then(($rates) => {
        expect($rates[0].getBoundingClientRect().top).to.be.greaterThan(
          $fees[0].getBoundingClientRect().bottom
        );
        expect($rates.outerWidth()).to.equal($fees.outerWidth());
      });
    });
    cy.screenshot('contract-page-usage-rates', { capture: 'fullPage' });
  });

  it('scrolls the table sideways once the page is narrower than 1184px', () => {
    stubApi();
    mountPage(true, 1184);
    feesScroller().should(($scroller) => expect(scrollsSideways($scroller)).to.equal(false));

    mountPage(true, 1183);
    feesScroller().should(($scroller) => expect(scrollsSideways($scroller)).to.equal(true));
  });

  it('filters the fees to those still running, or finished', () => {
    stubApi();
    mountPage();

    cy.contains('button', 'Ended').click();
    cy.contains('td', 'Migration assistance').should('exist');
    cy.contains('td', 'Installation and setup').should('exist');
    cy.contains('td', 'Cabinet, 42U').should('not.exist');

    cy.contains('button', 'Active').click();
    cy.contains('td', 'Cabinet, 42U').should('exist');
    cy.contains('td', 'Migration assistance').should('not.exist');
    cy.contains('One-time').should('not.exist');
  });

  it("shows a change of fees that's waiting as not billed yet", () => {
    stubApi({ pendingChange: true });
    cy.viewport(1440, 1000);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED);

    cy.contains('These services take effect on Jan 1, 2027').should('exist');
    cy.contains('Until then the account is billed on the earlier version').should('exist');
    cy.contains('8 services · from Jan 1, 2027 · bills on day 1 of each month').should('exist');

    // Nothing below has been billed: no last bill, no invoice matched to one.
    feeRow('Cabinet, 42U').within(() => {
      cy.contains('Starts Jan 1').should('exist');
      cy.contains('Dec 1, 2026').should('not.exist');
      cy.contains('for Jan 1 – Jan 31').should('exist');
    });
    cy.contains('a', '1042-0006').should('not.exist');
    cy.contains('Not billed yet').should('not.exist');
    // In arrears, the new fee's first bill is a period after the change.
    feeRow('Public IPv4 /28').within(() => {
      cy.contains('Feb 1, 2027').should('exist');
      cy.contains('for Jan 1 – Jan 31').should('exist');
    });
    // Its three months, counted from the contract's start, are over all the same.
    feeRow('Migration assistance').contains('Ended').should('exist');

    // Nothing says what's been invoiced: the earlier fees aren't known.
    cy.contains('invoiced so far').should('not.exist');
    // Renewals after the change are estimates, and say so.
    feeRow('Cabinet, 42U').contains('≈ Jan 1, 2027').should('exist');
    cy.contains("≈ Estimated from the offer's schedule.").should('exist');
    // The version billed today is a pick away.
    cy.get('[aria-label="Offer version"]').should('contain.text', 'Next · from Jan 1, 2027');
    cy.contains('which you can pick from the versions above').should('exist');
    cy.screenshot('contract-page-pending-change', { capture: 'fullPage' });
  });

  it("adds the offer's own estimate to billing's preview while a change waits", () => {
    stubApi({ pendingChange: true, currency: 'EUR' });
    // The provider previews the subscription as it is: the earlier version.
    const previewRequest = {
      statusCode: 201,
      body: {
        code: 'OK',
        path: '/x',
        data: {
          metadata: { name: `${ACCOUNT}-preview-x` },
          status: {
            phase: 'Succeeded',
            currencyCode: 'USD',
            total: '1200.00',
            lines: [
              {
                description: 'Cabinet, 42U',
                amount: '1200.00',
                period: { start: '2027-01-01T00:00:00Z', end: '2027-01-31T00:00:00Z' },
              },
            ],
          },
        },
      },
    };
    cy.intercept('POST', '**/invoicerequests*', previewRequest);
    cy.intercept('GET', '**/invoicerequests/*', { ...previewRequest, statusCode: 200 });
    cy.viewport(1440, 1000);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED, 'EUR');

    cy.get('[aria-label="Offer version"]').should('exist');
    cy.contains('button', 'Preview next invoice').click();
    cy.get('[role="dialog"]').within(() => {
      cy.contains('The offer changes on Jan 1, 2027').should('exist');
      cy.contains("This estimate, from the offer's schedule, does.").should('exist');
      // The new fees billed in advance on the change; the earlier cabinet isn't charged again.
      // In the account's currency.
      cy.contains('li', 'Platform support').should('contain.text', '€6,000.00');
      cy.contains('Estimated total before tax, plus usage').should('exist');
      cy.contains('The preview as billing has it now, without the change:').should('exist');
      cy.contains('Total before tax').parent().should('contain.text', '$1,200.00');
    });
    cy.screenshot('contract-page-preview-pending-change', { capture: 'viewport' });
  });

  it("shows billing's preview alone when a waiting change can't be estimated", () => {
    stubApi({ pendingChange: true, offersFail: true });
    cy.intercept('POST', '**/invoicerequests*', {
      statusCode: 201,
      body: {
        code: 'OK',
        path: '/x',
        data: {
          metadata: { name: `${ACCOUNT}-preview-y` },
          status: {
            phase: 'Succeeded',
            currencyCode: 'USD',
            total: '1200.00',
            lines: [{ description: 'Cabinet, 42U', amount: '1200.00' }],
          },
        },
      },
    }).as('preview');
    cy.intercept('GET', '**/invoicerequests/*', {
      statusCode: 200,
      body: {
        code: 'OK',
        path: '/x',
        data: {
          metadata: { name: `${ACCOUNT}-preview-y` },
          status: {
            phase: 'Succeeded',
            currencyCode: 'USD',
            total: '1200.00',
            lines: [{ description: 'Cabinet, 42U', amount: '1200.00' }],
          },
        },
      },
    });
    cy.viewport(1440, 1000);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED);

    cy.contains('button', 'Preview next invoice').click();
    cy.get('[role="dialog"]').within(() => {
      cy.contains('The offer changes on Jan 1, 2027').should('exist');
      cy.contains("The portal couldn't estimate the invoice with the change.").should('exist');
      cy.contains('Total before tax').parent().should('contain.text', '$1,200.00');
      // No half-made estimate: the earlier version's last charges aren't known.
      cy.contains('Estimated total').should('not.exist');
    });
  });

  it('shows the version billed today, picked from the versions, and goes back', () => {
    stubApi({ pendingChange: true });
    cy.viewport(1440, 1000);
    mountPage(true, 1440 - SUBNAV_W_EXPANDED);

    // The change waiting for its date is shown first.
    cy.get('[aria-label="Offer version"]')
      .should('contain.text', 'Next · from Jan 1, 2027')
      .click();
    cy.contains('[role="option"]', 'Current · Sep 1, 2026 – Dec 31, 2026').click();

    cy.contains('The version billed today').should('exist');
    cy.contains(
      'The account is billed on these services until Dec 31, 2026. The changed services take effect on Jan 1, 2027.'
    ).should('exist');
    cy.contains('2 services · Sep 1, 2026 – Dec 31, 2026 · bills on day 1 of each month').should(
      'exist'
    );
    // The same columns as the latest version, worked out from this one's schedule.
    ['Last renewal', 'Next renewal', 'Ends', 'Status'].forEach((column) =>
      cy.contains('th', column).should('exist')
    );
    feeRow('Cabinet, 42U').within(() => {
      cy.contains('td', /^1 cabinet$/).should('exist');
      cy.contains('$1,200.00').should('exist');
      cy.contains('Monthly').should('exist');
      cy.contains('Dec 1, 2026').should('exist');
      cy.contains('a', '1042-0006').should('exist');
      // Its next period is the changed services'.
      cy.contains('No more renewals').should('exist');
      cy.contains('Jan 1, 2027').should('exist');
      cy.contains('offer changes').should('exist');
      cy.contains('Active').should('exist');
    });
    feeRow('Installation and setup').within(() => {
      cy.contains('One time').should('exist');
      cy.contains('Sep 1, 2026').should('exist');
      cy.contains('Billed').should('exist');
    });
    // That version billed no usage.
    cy.contains('Usage rates').should('not.exist');
    cy.screenshot('contract-page-earlier-version', { capture: 'fullPage' });

    cy.contains('button', 'Back to latest version').click();
    cy.contains('These services take effect on Jan 1, 2027').should('exist');
    cy.contains('th', 'Next renewal').should('exist');
    cy.contains('Usage rates').should('exist');
  });

  it('says a draft is waiting, with a link to review it', () => {
    stubApi({ draft: true });
    mountPage();

    cy.contains('Draft changes, not published').should('exist');
    cy.contains('a', 'Review draft').should(
      'have.attr',
      'href',
      `/customers/billing-accounts/${ORG}/${ACCOUNT}/contract/edit`
    );
  });

  it('shows the offer an account without a custom one is billed on, the same way', () => {
    stubApi({ contract: false });
    mountPage(false);

    cy.contains('Halcyon Robotics Billing offer').should('exist');
    // Not the default offer new accounts get.
    cy.contains('Standard offer').should('exist');
    cy.contains('The offer this account is billed on, at its published prices').should('exist');
    // Billed from the entitlement's creation on the account's invoice day, like a contract.
    cy.contains('bills on day 1 of each month').should('exist');
    cy.contains('th', 'Next renewal').should('exist');
    feeRow('Platform fee').within(() => {
      cy.contains('$25.00').should('exist');
      cy.contains('Dec 1, 2026').should('exist');
      cy.contains('Jan 1, 2027').should('exist');
      cy.contains('Active').should('exist');
    });
    cy.contains('tr', 'Memory').should('exist');
    cy.contains('button', 'Preview next invoice').should('exist');
    cy.contains('a', 'Set up custom offer').should(
      'have.attr',
      'href',
      `/customers/billing-accounts/${ORG}/${ACCOUNT}/contract/edit`
    );
    cy.contains('This account has no custom offer').should('not.exist');
    cy.screenshot('contract-page-standard-offer', { capture: 'fullPage' });
  });
});
