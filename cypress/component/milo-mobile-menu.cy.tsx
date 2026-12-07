import { MiloMobileMenu } from '@/features/milo/components/navbar/milo-mobile-menu';
import { messages } from '@/modules/i18n/locales/en';
import { pluginKeys } from '@/modules/plugins/client/use-plugins';
import type { PublicPlugin } from '@/modules/plugins/types';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mount } from 'cypress/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

// A synthetic platform plugin whose nav entry has items: it nests under
// Operations as an "Infrastructure" group with three children.
const SLUG = 'infra-example';
const MOUNT = `/plugins/${SLUG}`;

const plugin: PublicPlugin = {
  slug: SLUG,
  displayName: 'Infra Example',
  devMode: false,
  deprecated: false,
  source: 'platform',
  manifest: {
    name: `${SLUG}.example`,
    version: '0.0.0',
    remoteEntry: 'remoteEntry.js',
    exposedModules: {},
    extensions: [
      {
        type: 'portal.nav/platform',
        properties: {
          id: 'infra',
          title: 'Infrastructure',
          icon: 'server',
          path: '',
          items: [
            { id: 'servers', title: 'Servers', path: '' },
            { id: 'inventory', title: 'Inventory', path: 'inventory' },
            { id: 'offerings', title: 'Offerings', path: 'offerings' },
          ],
        },
      },
    ] as PublicPlugin['manifest']['extensions'],
  },
};

// The menu reads `useEntityNav()` (useMatches), which needs a data router, so
// this builds its own instead of using cy.mount's declarative MemoryRouter.
// The real `useNavSections()` / `useActiveNav()` run against a seeded plugin
// list, so the menu and the active-nav resolver each build their own tree —
// the condition the review found.
function mountAt(pathname: string) {
  i18n.loadAndActivate({ locale: 'en', messages });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } },
  });
  queryClient.setQueryData(pluginKeys.list(), [plugin]);

  const router = createMemoryRouter([{ path: '*', element: <MiloMobileMenu /> }], {
    initialEntries: [pathname],
  });

  mount(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>
  );
  cy.get('button[aria-label="Open menu"]').click();
}

const childLink = (label: string) => cy.get('[role="dialog"]').contains('a', label);

describe('MiloMobileMenu — nested plugin children', () => {
  beforeEach(() => {
    cy.viewport(390, 844);
  });

  it('lights and announces only Inventory on a create page below it', () => {
    mountAt(`${MOUNT}/inventory/create/Rack`);

    childLink('Inventory').should('have.class', 'bg-card').and('have.attr', 'aria-current', 'page');
    childLink('Servers').should('not.have.class', 'bg-card').and('not.have.attr', 'aria-current');
    childLink('Offerings').should('not.have.class', 'bg-card').and('not.have.attr', 'aria-current');
    cy.get('[role="dialog"] [aria-current="page"]').should('have.length', 1);
  });

  it('lights and announces only Servers at the mount root', () => {
    mountAt(MOUNT);

    childLink('Servers').should('have.class', 'bg-card').and('have.attr', 'aria-current', 'page');
    childLink('Inventory').should('not.have.class', 'bg-card').and('not.have.attr', 'aria-current');
    cy.get('[role="dialog"] [aria-current="page"]').should('have.length', 1);
  });
});
