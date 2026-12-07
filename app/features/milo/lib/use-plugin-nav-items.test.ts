import { NAV_SECTIONS } from './nav-config';
import { resolveActiveNav, withPluginNavItems } from './use-active-section';
import { resolveActiveSubNavItem } from './use-active-subnav-item';
import { toPluginNavItems } from './use-plugin-nav-items';
import { resolvePluginIcon } from '@/modules/plugins/client/icon-map';
import type { PublicPlugin } from '@/modules/plugins/types';
import { describe, expect, it } from 'vitest';

const SLUG = 'infra-example';
const mount = `/plugins/${SLUG}`;

const items = [
  { id: 'servers', title: 'Servers', icon: 'server', path: '' },
  { id: 'machines', title: 'Machines', icon: 'cpu', path: 'machines' },
  { id: 'inventory', title: 'Inventory', icon: 'boxes', path: 'inventory' },
  { id: 'catalog', title: 'Catalog', icon: 'layers', path: 'catalog' },
  { id: 'profiles', title: 'Profiles', icon: 'settings', path: 'profiles' },
  { id: 'offerings', title: 'Offerings', icon: 'package', path: 'offerings' },
];

function plugin(navProperties: Record<string, unknown>): PublicPlugin {
  return {
    slug: SLUG,
    displayName: SLUG,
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
          properties: { id: 'infra', title: 'Infrastructure', icon: 'server', ...navProperties },
        },
      ] as PublicPlugin['manifest']['extensions'],
    },
  };
}

describe('toPluginNavItems', () => {
  it('keeps an entry without items a plain link, as before', () => {
    expect(toPluginNavItems(plugin({ path: '' }))).toEqual([
      { label: 'Infrastructure', href: mount, icon: resolvePluginIcon('server') },
    ]);
    expect(toPluginNavItems(plugin({ path: '/machines/' }))).toEqual([
      { label: 'Infrastructure', href: `${mount}/machines`, icon: resolvePluginIcon('server') },
    ]);
  });

  it('keeps an entry with an empty items list a plain link', () => {
    expect(toPluginNavItems(plugin({ path: '', items: [] }))[0].children).toBeUndefined();
  });

  it('nests items as children of one collapsible entry spanning the mount', () => {
    expect(toPluginNavItems(plugin({ path: '', items }))).toEqual([
      {
        label: 'Infrastructure',
        href: mount,
        icon: resolvePluginIcon('server'),
        match: mount,
        children: [
          { label: 'Servers', href: mount, icon: resolvePluginIcon('server') },
          { label: 'Machines', href: `${mount}/machines`, icon: resolvePluginIcon('cpu') },
          { label: 'Inventory', href: `${mount}/inventory`, icon: resolvePluginIcon('boxes') },
          { label: 'Catalog', href: `${mount}/catalog`, icon: resolvePluginIcon('layers') },
          { label: 'Profiles', href: `${mount}/profiles`, icon: resolvePluginIcon('settings') },
          { label: 'Offerings', href: `${mount}/offerings`, icon: resolvePluginIcon('package') },
        ],
      },
    ]);
  });

  it('keeps the entry path as the dropdown link while matching the whole mount', () => {
    const [entry] = toPluginNavItems(plugin({ path: 'machines', items }));
    expect(entry.href).toBe(`${mount}/machines`);
    expect(entry.match).toBe(mount);
  });

  it('orders children by order, then declared order', () => {
    const [entry] = toPluginNavItems(
      plugin({
        path: '',
        items: [
          { id: 'a', title: 'A', path: 'a' },
          { id: 'b', title: 'B', path: 'b', order: 1 },
        ],
      })
    );
    expect(entry.children?.map((c) => c.label)).toEqual(['B', 'A']);
  });
});

describe('Operations rail with a nested plugin entry', () => {
  const sections = withPluginNavItems(NAV_SECTIONS, toPluginNavItems(plugin({ path: '', items })));

  it('lists Infrastructure after the built-in Operations entries', () => {
    const operations = sections.find((s) => s.id === 'operations');
    expect(operations?.subNav?.groups[0].items.map((i) => i.label)).toEqual([
      'Activity',
      'Email Activity',
      'Infrastructure',
    ]);
  });

  // The rail and the breadcrumb read pathname only, so a query string
  // (`?kind=Rack&record=x`) never changes the result.
  it.each([
    ['the mount', mount, 'Servers'],
    ['an item page (query string ignored)', `${mount}/inventory`, 'Inventory'],
    ['a create page below an item', `${mount}/inventory/create/Rack`, 'Inventory'],
    ['the last item', `${mount}/offerings`, 'Offerings'],
    ['a page no item covers', `${mount}/unknown`, 'Servers'],
  ])('on %s: Operations active, Infrastructure expanded, %s lit', (_name, pathname, child) => {
    const { section, subItem } = resolveActiveNav(sections, pathname);
    expect(section?.id).toBe('operations');
    expect(subItem?.label).toBe('Infrastructure');

    const active = resolveActiveSubNavItem(section!.subNav!.groups, pathname);
    expect(active.parent?.label).toBe('Infrastructure');
    expect(active.item?.label).toBe(child);
  });

  it('does not claim a plugin whose slug only shares a prefix', () => {
    expect(resolveActiveNav(sections, `${mount}-other`).section?.id).not.toBe('operations');
  });

  it('leaves the built-in entries working', () => {
    const { section } = resolveActiveNav(sections, '/operations/email-activity');
    const active = resolveActiveSubNavItem(section!.subNav!.groups, '/operations/email-activity');
    expect(active.item?.label).toBe('Email Activity');
    expect(active.parent).toBeUndefined();
  });
});
