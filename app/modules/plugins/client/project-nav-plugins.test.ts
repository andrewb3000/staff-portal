import { findProjectIndexPage, findProjectNavPlugins } from './project-nav-plugins';
import type { PublicPlugin } from '@/modules/plugins/types';
import { describe, expect, it } from 'vitest';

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

describe('findProjectIndexPage', () => {
  it('treats "/" like "" as the index', () => {
    const p = plugin('a', 'A', [projectPage(':name'), projectPage('/')]);
    expect(findProjectIndexPage(p)?.properties.path).toBe('/');
  });

  it('ignores platform pages and non-index project pages', () => {
    const p = plugin('a', 'A', [
      { type: 'portal.page/platform', properties: { path: '', component: { $codeRef: 'Page' } } },
      projectPage(':namespace/:name'),
    ]);
    expect(findProjectIndexPage(p)).toBeUndefined();
  });
});

describe('findProjectNavPlugins', () => {
  it('lists only plugins with a project index page, carrying label and icon', () => {
    const result = findProjectNavPlugins([
      plugin('metal-datumapis-com', 'Bare Metal', [
        projectPage('', { label: 'Machines', icon: 'server' }),
        projectPage(':namespace/:machineName'),
      ]),
      plugin('detail-only', 'Detail Only', [projectPage(':name')]),
      plugin('platform-only', 'Platform Only', [
        { type: 'portal.page/platform', properties: { path: '', component: { $codeRef: 'Page' } } },
      ]),
    ]);
    expect(result).toEqual([
      { slug: 'metal-datumapis-com', displayName: 'Bare Metal', label: 'Machines', icon: 'server' },
    ]);
  });

  it('orders by display name, then slug', () => {
    const result = findProjectNavPlugins([
      plugin('z', 'Zeta', [projectPage('')]),
      plugin('b2', 'Alpha', [projectPage('')]),
      plugin('b1', 'Alpha', [projectPage('')]),
      plugin('m', 'Bare Metal', [projectPage('')]),
    ]);
    expect(result.map((p) => p.slug)).toEqual(['b1', 'b2', 'm', 'z']);
  });
});
