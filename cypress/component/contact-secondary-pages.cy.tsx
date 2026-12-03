import { ContactGroupsTable } from '@/features/contact/components/contact-groups-table';
import { ContactNotesTable } from '@/features/contact/components/contact-notes-table';
import { ContactUserBanner } from '@/features/contact/components/contact-user-banner';
import { DetailShell } from '@/features/milo/components/page/detail-shell';
import { httpClient } from '@/modules/axios/axios.client';
import { AppProvider } from '@/providers/app.provider';
import { RHFAdapter } from '@datum-cloud/datum-ui/form/adapters/rhf';
import { i18n } from '@lingui/core';
import { I18nProvider } from '@lingui/react';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { client } from '@openapi/shared/client.gen';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mount } from 'cypress/react';
import { createMemoryRouter, RouterProvider } from 'react-router';

// A user with two linked contacts: Milo's own (the primary, shown on the user
// page) and a second one. The second contact's page must read and write that
// contact's notes and groups, never the primary's. The route modules import
// server-only code, so this mounts what they render (the contact layout's shell
// and banner, and the Notes and Contact groups tables) with the contact the
// layout loader returns for a secondary; layout.test.ts covers that loader.
const USER_ID = '402055252913696717';
const PRIMARY_NAME = `user-${USER_ID}`;
const secondary: ComMiloapisNotificationV1Alpha1Contact = {
  metadata: {
    name: 'contact-second',
    namespace: 'default',
    creationTimestamp: '2026-01-01T00:00:00Z',
  },
  spec: {
    email: 'second@example.com',
    givenName: 'Ada',
    familyName: 'Second',
    subject: { apiGroup: 'iam.miloapis.com', kind: 'User', name: USER_ID },
  },
};

const proxy = (data: unknown, statusCode = 200) => ({
  statusCode,
  body: { code: 'OK', path: '/x', data },
});

const testQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });

/** The contact layout as it renders for a secondary contact. */
const SecondaryContactShell = () => (
  <DetailShell
    name="Ada Second"
    subtitle={secondary.spec?.email}
    banner={<ContactUserBanner userId={USER_ID} userName="Ada Lovelace" />}
  />
);

/** Mounts the secondary contact's page at `tab`. */
const mountSecondaryContact = (tab: 'notes' | 'groups') => {
  client.setConfig({ axios: httpClient });
  const router = createMemoryRouter(
    [
      {
        id: 'root',
        path: '/',
        loader: () => ({ ENV: {} }),
        children: [
          {
            id: 'contact-detail',
            path: 'marketing/contacts/:namespace/:contactName',
            Component: SecondaryContactShell,
            children: [
              { path: 'notes', element: <ContactNotesTable contact={secondary} /> },
              { path: 'groups', element: <ContactGroupsTable contact={secondary} /> },
            ],
          },
        ],
      },
    ],
    { initialEntries: [`/marketing/contacts/default/contact-second/${tab}`] }
  );
  return mount(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={testQueryClient()}>
        <AppProvider user={{ metadata: { name: 'staff-1' }, spec: { email: 's@datum.net' } }}>
          <RHFAdapter>
            <RouterProvider router={router} />
          </RHFAdapter>
        </AppProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
};

describe("A user's secondary contact keeps its own page", () => {
  it('shows a banner naming the user, linking to the user page', () => {
    cy.intercept('GET', '**/notes*', proxy({ items: [] }));
    mountSecondaryContact('notes');
    cy.get('[data-testid="contact-user-banner"]')
      .should('contain.text', 'This contact belongs to Ada Lovelace')
      .find('a')
      .should('have.attr', 'href', `/customers/users/${USER_ID}`);
  });

  it("reads and writes the secondary contact's notes, not the primary's", () => {
    cy.intercept('GET', '**/notes*', (req) => {
      req.reply(proxy({ items: [] }));
    }).as('listNotes');
    cy.intercept('POST', '**/notes*', (req) => {
      req.reply(proxy({ metadata: { name: 'note-1', namespace: 'default' } }, 201));
    }).as('createNote');

    mountSecondaryContact('notes');

    cy.wait('@listNotes').then(({ request }) => {
      const url = decodeURIComponent(request.url);
      expect(url).to.contain('/namespaces/default/notes');
      expect(url).to.contain('spec.subjectRef.name=contact-second');
      expect(url).not.to.contain(PRIMARY_NAME);
    });

    cy.contains('button', 'Add note').click();
    cy.get('textarea').type('Called about the second account');
    cy.get('[role="dialog"]').contains('button', 'Add').click();

    cy.wait('@createNote').then(({ request }) => {
      expect(request.url).to.contain('/namespaces/default/notes');
      expect(request.body.spec.subjectRef).to.deep.equal({
        apiGroup: 'notification.miloapis.com',
        kind: 'Contact',
        name: 'contact-second',
        namespace: 'default',
      });
    });
  });

  it("reads and writes the secondary contact's contact groups, not the primary's", () => {
    cy.intercept('POST', '**/graphql*', (req) => {
      req.reply({
        statusCode: 200,
        body: { data: { contactMembershipsWithGroups: { continue: null, items: [] } } },
      });
    }).as('listMemberships');
    cy.intercept(
      'GET',
      '**/contactgroups*',
      proxy({
        items: [
          {
            metadata: { name: 'newsletter', namespace: 'default' },
            spec: { displayName: 'Newsletter', visibility: 'public' },
          },
        ],
      })
    );
    cy.intercept('POST', '**/contactgroupmemberships*', (req) => {
      req.reply(proxy({ metadata: { name: 'cgm-1', namespace: 'default' } }, 201));
    }).as('createMembership');

    mountSecondaryContact('groups');

    cy.wait('@listMemberships').then(({ request }) => {
      const body = JSON.stringify(request.body);
      expect(body).to.contain('spec.contactRef.name=contact-second');
      expect(body).not.to.contain(PRIMARY_NAME);
    });

    cy.contains('button', 'Add').click();
    cy.get('[role="dialog"]').contains('Select contact group').click();
    cy.contains('[role="option"]', 'Newsletter').click();
    cy.get('[role="dialog"]').contains('button', /^Add$/).click();

    cy.wait('@createMembership').then(({ request }) => {
      expect(request.body.spec.contactRef).to.deep.equal({
        name: 'contact-second',
        namespace: 'default',
      });
      expect(request.body.spec.contactGroupRef).to.deep.equal({
        name: 'newsletter',
        namespace: 'default',
      });
    });
  });
});
