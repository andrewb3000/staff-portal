import { getSubNavExtension, matchPluginNavItem, sortNavItems } from './match-extension';
import type { NavPlatformItem, PublicPlugin } from '@/modules/plugins/types';
import { describe, expect, it } from 'vitest';

const items: NavPlatformItem[] = [
  { id: 'servers', title: 'Servers', icon: 'server', path: '' },
  { id: 'machines', title: 'Machines', icon: 'cpu', path: 'machines' },
  { id: 'inventory', title: 'Inventory', icon: 'boxes', path: 'inventory' },
  { id: 'catalog', title: 'Catalog', icon: 'layers', path: 'catalog' },
  { id: 'profiles', title: 'Profiles', icon: 'settings', path: 'profiles' },
  { id: 'offerings', title: 'Offerings', icon: 'package', path: 'offerings' },
];

function nav(id: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'portal.nav/platform',
    properties: { id, title, icon: 'server', path: '', ...extra },
  };
}

function manifest(extensions: unknown[]): PublicPlugin['manifest'] {
  return {
    name: 'infra.example',
    version: '0.0.0',
    remoteEntry: 'remoteEntry.js',
    exposedModules: {},
    extensions: extensions as PublicPlugin['manifest']['extensions'],
  };
}

describe('matchPluginNavItem', () => {
  const titleOf = (splat: string) => matchPluginNavItem(items, splat)?.title;

  it.each([
    ['the mount root', '', 'Servers'],
    ['a trailing slash on the mount', '/', 'Servers'],
    ['an item page', 'inventory', 'Inventory'],
    ['a page below an item', 'inventory/rack-1', 'Inventory'],
    ['a page below an item, slashes around it', '/machines/m1/', 'Machines'],
    ['a create page below an item', 'inventory/create/Rack', 'Inventory'],
    ['another item page', 'offerings', 'Offerings'],
    ['a page no item covers (root fallback)', 'unknown/page', 'Servers'],
    ['a path that only shares a prefix with an item', 'inventory-old', 'Servers'],
  ])('matches %s', (_name, splat, expected) => {
    expect(titleOf(splat)).toBe(expected);
  });

  it('prefers the most specific path', () => {
    const nested: NavPlatformItem[] = [
      { id: 'a', title: 'A', path: 'a' },
      { id: 'ab', title: 'AB', path: 'a/b' },
    ];
    expect(matchPluginNavItem(nested, 'a/b/c')?.id).toBe('ab');
    expect(matchPluginNavItem(nested, 'a/c')?.id).toBe('a');
  });

  it('matches nothing without a root item when no path covers the page', () => {
    expect(matchPluginNavItem(items.slice(1), 'unknown')).toBeNull();
  });
});

describe('sortNavItems', () => {
  it('keeps declared order when no item has an order', () => {
    expect(sortNavItems(items).map((i) => i.id)).toEqual(items.map((i) => i.id));
  });

  it('puts ordered items first, ascending, and the rest in declared order', () => {
    const sorted = sortNavItems([
      { id: 'x', title: 'X', path: 'x' },
      { id: 'b', title: 'B', path: 'b', order: 2 },
      { id: 'y', title: 'Y', path: 'y' },
      { id: 'a', title: 'A', path: 'a', order: 1 },
    ]);
    expect(sorted.map((i) => i.id)).toEqual(['a', 'b', 'x', 'y']);
  });
});

describe('getSubNavExtension', () => {
  it('is undefined when no nav extension declares items', () => {
    expect(getSubNavExtension(manifest([nav('infra', 'Infra')]))).toBeUndefined();
    expect(getSubNavExtension(manifest([nav('infra', 'Infra', { items: [] })]))).toBeUndefined();
  });

  it('picks the first nav extension (by order) that declares items', () => {
    const ext = getSubNavExtension(
      manifest([
        nav('plain', 'Plain', { order: 1 }),
        nav('second', 'Second', { order: 3, items }),
        nav('first', 'First', { order: 2, items }),
      ])
    );
    expect(ext?.properties.id).toBe('first');
  });
});
