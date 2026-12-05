import { type EntityNav } from './nav-config';
import { projectPluginNavItems, withProjectPluginNav } from './project-plugin-nav';
import { resolveActiveSubNavItem } from './use-active-subnav-item';
import { FALLBACK_ICON, resolvePluginIcon } from '@/modules/plugins/client/icon-map';
import type { PublicPlugin } from '@/modules/plugins/types';
import { ENTITY_ICONS } from '@/utils/config/icons.config';
import { describe, expect, it } from 'vitest';

const PROJECT = 'p1';
const base = `/customers/projects/${PROJECT}`;

function projectPage(path: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'portal.page/project',
    properties: { path, component: { $codeRef: 'Page' }, ...extra },
  };
}

function plugin(slug: string, displayName: string, extensions: unknown[]): PublicPlugin {
  return {
    slug,
    displayName,
    devMode: false,
    deprecated: false,
    source: 'platform',
    manifest: {
      name: `${slug}.example`,
      version: '0.0.0',
      remoteEntry: 'remoteEntry.js',
      exposedModules: { Page: './Page' },
      extensions: extensions as PublicPlugin['manifest']['extensions'],
    },
  };
}

const compute = plugin('compute', 'Workloads', [
  {
    type: 'portal.resource/platform',
    properties: {
      id: 'workloads',
      type: 'workload',
      label: 'Workload',
      searchTarget: { group: 'compute.datumapis.com', version: 'v1alpha', kind: 'Workload' },
    },
  },
  projectPage(''),
  projectPage(':workloadName'),
]);

const metal = plugin('metal-datumapis-com', 'Bare Metal', [
  projectPage(''),
  projectPage(':namespace/:machineName'),
]);

const metalLabelled = plugin('metal-datumapis-com', 'Bare Metal', [
  projectPage('', { label: 'Machines', icon: 'server' }),
  projectPage(':namespace/:machineName'),
]);

function projectNav(): EntityNav {
  return {
    title: 'Project',
    groups: [
      {
        items: [
          { label: 'Overview', href: base },
          { label: 'Domains', href: `${base}/domains` },
          { label: 'Metrics', href: `${base}/export-policies` },
        ],
      },
    ],
  };
}

const labels = (nav: EntityNav) => nav.groups[0].items.map((i) => i.label);

describe('projectPluginNavItems', () => {
  it('keeps Compute > Workloads unchanged', () => {
    expect(projectPluginNavItems(PROJECT, [compute])).toEqual([
      {
        label: 'Compute',
        icon: ENTITY_ICONS.workload,
        match: `${base}/plugins/compute`,
        children: [{ label: 'Workloads', href: `${base}/plugins/compute` }],
      },
    ]);
  });

  it('gives a plugin with a project index page a single item with the fallback icon', () => {
    expect(projectPluginNavItems(PROJECT, [metal])).toEqual([
      {
        label: 'Bare Metal',
        icon: FALLBACK_ICON,
        href: `${base}/plugins/metal-datumapis-com`,
        match: `${base}/plugins/metal-datumapis-com`,
      },
    ]);
  });

  it('renders an index label as a child under the display name, with the declared icon', () => {
    expect(projectPluginNavItems(PROJECT, [metalLabelled])).toEqual([
      {
        label: 'Bare Metal',
        icon: resolvePluginIcon('server'),
        match: `${base}/plugins/metal-datumapis-com`,
        children: [{ label: 'Machines', href: `${base}/plugins/metal-datumapis-com` }],
      },
    ]);
  });

  it('gives no entry to a plugin without a project index page', () => {
    const detailOnly = plugin('detail-only', 'Detail Only', [projectPage(':name')]);
    expect(projectPluginNavItems(PROJECT, [detailOnly])).toEqual([]);
  });

  it('puts Compute first, then other plugins by display name, without duplicating Compute', () => {
    const zeta = plugin('zeta', 'Zeta', [projectPage('')]);
    const alpha = plugin('alpha', 'Alpha', [projectPage('')]);
    const items = projectPluginNavItems(PROJECT, [zeta, metal, compute, alpha]);
    expect(items.map((i) => i.label)).toEqual(['Compute', 'Alpha', 'Bare Metal', 'Zeta']);
  });
});

describe('withProjectPluginNav', () => {
  it('returns the nav untouched when no plugin has a project index page', () => {
    const nav = projectNav();
    expect(withProjectPluginNav(nav, PROJECT, [])).toBe(nav);
  });

  it('splices plugin entries right after Domains', () => {
    const nav = withProjectPluginNav(projectNav(), PROJECT, [metal, compute]);
    expect(labels(nav)).toEqual(['Overview', 'Domains', 'Compute', 'Bare Metal', 'Metrics']);
  });

  it('leaves a nav without Domains unchanged', () => {
    const nav: EntityNav = { title: 'x', groups: [{ items: [{ label: 'Overview', href: base }] }] };
    expect(labels(withProjectPluginNav(nav, PROJECT, [metal]))).toEqual(['Overview']);
  });
});

describe('active matching for plugin entries', () => {
  const nav = withProjectPluginNav(projectNav(), PROJECT, [compute, metal]);
  const labelledNav = withProjectPluginNav(projectNav(), PROJECT, [compute, metalLabelled]);
  const mount = `${base}/plugins/metal-datumapis-com`;

  it.each([
    ['the index', mount],
    ['a machine detail page', `${mount}/default/srv1`],
  ])('highlights Bare Metal on %s', (_name, pathname) => {
    expect(resolveActiveSubNavItem(nav.groups, pathname).item?.label).toBe('Bare Metal');
  });

  it('highlights the labelled child and expands its group under any mount path', () => {
    const active = resolveActiveSubNavItem(labelledNav.groups, `${mount}/default/srv1`);
    expect(active.item?.label).toBe('Machines');
    expect(active.parent?.label).toBe('Bare Metal');
  });

  it('still highlights Compute > Workloads on compute pages', () => {
    const active = resolveActiveSubNavItem(nav.groups, `${base}/plugins/compute/web`);
    expect(active.item?.label).toBe('Workloads');
    expect(active.parent?.label).toBe('Compute');
  });

  it('does not match a plugin whose slug merely shares a prefix', () => {
    const active = resolveActiveSubNavItem(nav.groups, `${mount}-other`);
    expect(active.item?.label).not.toBe('Bare Metal');
  });
});
