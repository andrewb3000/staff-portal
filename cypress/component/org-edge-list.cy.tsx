import { EdgeList, type EdgeRow } from '@/features/edge';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mount } from 'cypress/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

const row = (name: string, projectName: string): EdgeRow =>
  ({ edge: { metadata: { name, uid: `uid-${name}` } }, projectName }) as EdgeRow;

// ListTable reads the route matches, so this needs a data router.
const mountList = (props: { data: EdgeRow[]; failedProjects?: string[] }) => {
  const router = createMemoryRouter(
    [
      {
        path: '/customers/organizations/acme/edge',
        element: <EdgeList loading={false} showProjectColumn linkBuilder={() => null} {...props} />,
      },
    ],
    { initialEntries: ['/customers/organizations/acme/edge'] }
  );
  return mount(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <div className="flex h-[600px] flex-col">
          <RouterProvider router={router} />
        </div>
      </QueryClientProvider>
    </I18nProvider>
  );
};

describe('EdgeList across an organization', () => {
  it('names the projects that failed above the rows that loaded', () => {
    mountList({ data: [row('edge-1', 'proj-c')], failedProjects: ['proj-a', 'proj-b'] });

    cy.get('[role="alert"]')
      .should('contain.text', "couldn't be loaded")
      .and('contain.text', 'proj-a, proj-b');
    cy.contains('tbody tr', 'edge-1').should('exist');
    cy.screenshot('org-edge-list-partial-failure');
  });

  it('shows no warning when every project loaded', () => {
    mountList({ data: [row('edge-1', 'proj-c')], failedProjects: [] });

    cy.contains('tbody tr', 'edge-1').should('exist');
    cy.get('[role="alert"]').should('not.exist');
  });
});
