import { MiloSubNav } from '@/features/milo/components/sub-nav/milo-sub-nav';
import { type EntityNav, type NavSubNav } from '@/features/milo/lib/nav-config';
import { Activity } from 'lucide-react';
import { useState } from 'react';

const ORG_ROOT = '/customers/organizations/datum-cloud';

const entityNav: EntityNav = {
  backTo: { label: 'Organizations', href: '/customers/organizations' },
  title: 'Datum Cloud',
  groups: [
    {
      items: [
        { label: 'Overview', href: ORG_ROOT },
        {
          label: 'Activity',
          icon: Activity,
          match: `${ORG_ROOT}/activity`,
          children: [
            { label: 'Feed', href: `${ORG_ROOT}/activity` },
            { label: 'Events', href: `${ORG_ROOT}/activity/events` },
          ],
        },
      ],
    },
  ],
};

describe('MiloSubNav — D1 nested collapsible groups', () => {
  beforeEach(() => {
    // The rail's collapsed/expanded preference persists via the
    // `sidebar_state` cookie (D3) — clear it so each test starts from the
    // entity rail's D4 default (expanded), independent of prior tests/runs.
    // Mounted directly (no root loader), so the component falls back to
    // reading this cookie itself — see useSubNavOpen's `initialOpen`.
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  // cy.mount wraps the component in <Route path={path} element={...}/> — a
  // wildcard path so it renders regardless of `initialEntries`, since these
  // tests deep-link past the default '/'.
  const mountAt = (pathname: string) =>
    cy.mount(<MiloSubNav nav={entityNav} />, { initialEntries: [pathname], path: '*' });

  it('auto-expands a group whose child matches the current URL', () => {
    mountAt(`${ORG_ROOT}/activity/events`);

    // Both children are visible without clicking anything.
    cy.contains('Feed').should('be.visible');
    cy.contains('Events').should('be.visible');
  });

  it('highlights the active child, not its siblings', () => {
    mountAt(`${ORG_ROOT}/activity/events`);

    cy.contains('a', 'Events').should('have.class', 'bg-card');
    cy.contains('a', 'Feed').should('not.have.class', 'bg-card');
  });

  it('activates the group at its root URL, highlighting the matching child (group-root tie)', () => {
    // The parent's `match` (`…/activity`) equals Feed's `href`, so both tie on
    // length. The child must win: otherwise the parent takes the match and
    // renders as a non-highlightable group header, leaving nothing active and
    // the group collapsed (the bug this covers).
    mountAt(`${ORG_ROOT}/activity`);

    cy.contains('Feed').should('be.visible');
    cy.contains('a', 'Feed').should('have.class', 'bg-card');
    cy.contains('a', 'Events').should('not.have.class', 'bg-card');
  });

  it('stays collapsed when no child matches, and expands on click', () => {
    mountAt(ORG_ROOT);

    cy.contains('Feed').should('not.exist');
    cy.contains('Events').should('not.exist');

    cy.contains('button', 'Activity').click();

    cy.contains('Feed').should('be.visible');
    cy.contains('Events').should('be.visible');
  });

  it('renders the entity header (back-link + title) expanded by default (D4)', () => {
    mountAt(ORG_ROOT);

    cy.contains('Organizations').should('be.visible');
    cy.contains('Datum Cloud').should('be.visible');
  });
});

// Regression: MiloShell renders `<MiloSubNav nav={...}>` at the same tree
// position/type whether it's showing a section's rail or an entity's — a
// client-side navigation between them (e.g. the Customers list -> an org
// detail page) re-renders MiloSubNav, it does not remount it. A collapsed
// state that was only ever set from the *first* `defaultCollapsed` it saw
// would silently keep the entity rail collapsed on every first visit,
// hiding every label (#676 CI failure).
const sectionNav: NavSubNav = {
  defaultCollapsed: true,
  groups: [{ items: [{ label: 'Organizations', href: '/customers/organizations' }] }],
};

function SectionThenEntity() {
  const [nav, setNav] = useState<NavSubNav | EntityNav>(sectionNav);
  return (
    <div>
      <button type="button" onClick={() => setNav(entityNav)}>
        Go to org
      </button>
      <MiloSubNav nav={nav} />
    </div>
  );
}

describe('MiloSubNav — collapsed state does not leak across a nav-type switch', () => {
  beforeEach(() => {
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  it("shows the entity rail's own expanded default (D4), even though the prior section rail was collapsed", () => {
    cy.mount(<SectionThenEntity />, { path: '*' });

    // Sanity: the section rail starts collapsed (icon-only) per its own
    // default. The label is always mounted and opacity-faded (Phase 4), not
    // unmounted, so this checks the CSS opacity directly rather than DOM
    // presence or `not.be.visible` (Cypress's visibility algorithm isn't
    // documented as treating `opacity: 0` as invisible). `justify-between`
    // picks out the *outer* label span specifically — the one the fade CSS
    // (`[data-slot='sidebar-menu-button'] > span:last-child`) actually
    // targets — since opacity isn't inherited: asserting on the nested inner
    // span (which wraps just the text, for truncation) would see its own
    // default `1`, not the ancestor's `0`.
    cy.get('span.justify-between').should('have.css', 'opacity', '0');

    cy.contains('button', 'Go to org').click();

    // Same MiloSubNav instance, now showing the entity rail — its own D4
    // default (expanded) applies, not the section rail's collapsed state.
    cy.contains('Overview').should('be.visible');
    cy.contains('Datum Cloud').should('be.visible');
  });
});

// A platform plugin's nav entry with `items` nests in the Operations section
// rail as a D1 group (see `toPluginNavItems`): the section rail renders it
// with the same collapsible chrome as an entity rail.
const PLUGIN_MOUNT = '/plugins/infra-example';

const operationsNav: NavSubNav = {
  defaultCollapsed: false,
  groups: [
    {
      items: [
        { label: 'Activity', href: '/operations/activity' },
        { label: 'Email Activity', href: '/operations/email-activity' },
        {
          label: 'Infrastructure',
          href: PLUGIN_MOUNT,
          match: PLUGIN_MOUNT,
          children: [
            { label: 'Servers', href: PLUGIN_MOUNT },
            { label: 'Inventory', href: `${PLUGIN_MOUNT}/inventory` },
            { label: 'Offerings', href: `${PLUGIN_MOUNT}/offerings` },
          ],
        },
      ],
    },
  ],
};

describe('MiloSubNav — Operations rail with a nested plugin entry', () => {
  beforeEach(() => {
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  const mountAt = (pathname: string) =>
    cy.mount(<MiloSubNav nav={operationsNav} />, { initialEntries: [pathname], path: '*' });

  it('keeps the Operations entries and expands the plugin group on a plugin page', () => {
    mountAt(`${PLUGIN_MOUNT}/inventory/create/Rack`);

    cy.contains('a', 'Activity').should('be.visible');
    cy.contains('a', 'Email Activity').should('be.visible');
    cy.contains('button', 'Infrastructure').should('have.attr', 'aria-expanded', 'true');
    cy.contains('a', 'Inventory').should('have.class', 'bg-card');
    cy.contains('a', 'Servers').should('not.have.class', 'bg-card');
  });

  it('announces only Inventory as the current page below it, not the mount-root Servers', () => {
    mountAt(`${PLUGIN_MOUNT}/inventory/create/Rack`);

    cy.contains('a', 'Inventory').should('have.attr', 'aria-current', 'page');
    cy.contains('a', 'Servers').should('not.have.attr', 'aria-current');
    cy.contains('a', 'Offerings').should('not.have.attr', 'aria-current');
    cy.get('[aria-current="page"]').should('have.length', 1);
  });

  it('lights and announces the mount-root item only at the mount', () => {
    mountAt(PLUGIN_MOUNT);

    cy.contains('a', 'Servers').should('have.class', 'bg-card');
    cy.contains('a', 'Inventory').should('not.have.class', 'bg-card');
    cy.contains('a', 'Servers').should('have.attr', 'aria-current', 'page');
    cy.get('[aria-current="page"]').should('have.length', 1);
  });

  it('keeps the group collapsed off the plugin', () => {
    mountAt('/operations/activity');

    cy.contains('a', 'Activity').should('have.class', 'bg-card');
    cy.contains('button', 'Infrastructure').should('have.attr', 'aria-expanded', 'false');
    cy.contains('Servers').should('not.exist');
  });
});
