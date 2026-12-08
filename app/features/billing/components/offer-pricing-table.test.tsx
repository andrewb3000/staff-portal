import { OfferPricingTable } from './offer-pricing-table';
import type { ComMiloapisBillingV1Alpha1ServicePricing } from '@openapi/billing.miloapis.com/v1alpha1';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/resources/request/client', () => ({
  useServiceListQuery: () => ({ data: { items: [] } }),
}));
vi.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));
vi.mock('@lingui/react/macro', () => ({
  Trans: ({ children }: { children: React.ReactNode }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace('#', String(value)),
}));

const pricing = (
  name: string,
  chargeType: 'Usage' | 'Recurring'
): ComMiloapisBillingV1Alpha1ServicePricing =>
  ({
    metadata: { name },
    spec: { chargeType, displayName: name, serviceRef: 'compute.datumapis.com' },
  }) as ComMiloapisBillingV1Alpha1ServicePricing;

const render = (props: Partial<Parameters<typeof OfferPricingTable>[0]>) =>
  renderToStaticMarkup(
    <OfferPricingTable
      pricings={[pricing('compute-cpu', 'Usage')]}
      value={{
        servicePricingNames: ['compute-cpu', 'rack'],
        discounts: { general: '', overrides: {} },
      }}
      onChange={() => undefined}
      chargeTypes={[]}
      {...props}
    />
  );

describe('OfferPricingTable', () => {
  it('lists an included pricing the catalog does not have, to be removed', () => {
    const html = render({ chargeTypes: ['Usage', 'Recurring'] });
    expect(html).toContain('1 service pricing on this Offer isn&#x27;t in the catalog');
    expect(html).toContain('rack');
    expect(html).toContain('Remove');
    expect(html).toContain('keeps the charge types it was last saved with');
    expect(html).not.toContain('Blocks saving');
    // Only what the catalog has counts as ticked in the table.
    expect(html).toContain('1 of 1 ticked');
  });

  it('says which missing pricing stops the Offer being saved', () => {
    const html = render({ blockingNames: ['rack'] });
    expect(html).toContain('Blocks saving');
    expect(html).toContain('can&#x27;t be saved while a pricing marked below');
    expect(html).not.toContain('Charge types:');
  });

  it('shows no warning when everything included is in the catalog', () => {
    const html = render({
      value: { servicePricingNames: ['compute-cpu'], discounts: { general: '', overrides: {} } },
      chargeTypes: ['Usage'],
    });
    expect(html).not.toContain('in the catalog');
    expect(html).toContain('Charge types:');
  });
});
