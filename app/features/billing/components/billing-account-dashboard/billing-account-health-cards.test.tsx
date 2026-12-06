import type { ContractNextInvoice } from '../../hooks';
import type { BillingAccount } from '../../utils';
import { NextInvoiceTile } from './billing-account-health-cards';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  Plural: ({ value }: { value: number }) => String(value),
}));
vi.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

const nextInvoice = vi.hoisted(() => ({ current: { isLoading: false } as ContractNextInvoice }));
vi.mock('../../hooks', () => ({
  useContractNextInvoice: () => nextInvoice.current,
  useAccountInvoices: () => ({ isLoading: false, isError: false, hasMore: false }),
  useAccountUsageSpend: () => ({ isLoading: false, isError: false, isComparisonLoading: false }),
}));

const render = (node: React.ReactElement) =>
  renderToStaticMarkup(node).replaceAll('&#x27;', "'").replaceAll('&amp;', '&');

const now = new Date('2026-12-04T10:00:00Z');
const account = {
  metadata: { name: 'acme' },
  spec: { currencyCode: 'EUR' },
} as unknown as BillingAccount;
const contract = { startsAt: new Date('2026-09-01T00:00:00Z'), started: true };

const tile = () =>
  render(<NextInvoiceTile orgName="acme" account={account} now={now} contract={contract} />);

describe('NextInvoiceTile', () => {
  beforeEach(() => {
    nextInvoice.current = { isLoading: false };
  });

  it("labels the offer schedule's figure an estimate, in the account's currency", () => {
    nextInvoice.current = {
      isLoading: false,
      invoice: {
        date: new Date('2027-01-01T00:00:00Z'),
        charges: [],
        total: 1234.5,
        billsUsage: true,
      },
    };
    const html = tile();
    expect(html).toContain('Estimate');
    expect(html).toContain('€1,234.50');
    expect(html).toContain("Estimated from the offer's schedule, before tax.");
  });

  it("shows only the date, unlabelled, when there's no estimate", () => {
    const html = tile();
    expect(html).not.toContain('Estimate');
    expect(html).not.toContain('€');
  });
});
