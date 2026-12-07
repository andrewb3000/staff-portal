import { validateManifest } from './manifest.schema';
import { describe, expect, it } from 'vitest';

function manifest(projectPageProperties: Record<string, unknown>) {
  return {
    name: 'metal.example',
    version: '0.0.0',
    sdk: { name: '@datum-cloud/portal-plugin-sdk', range: '^1.0.0' },
    remoteEntry: 'remoteEntry.js',
    exposedModules: { Machines: './Machines' },
    extensions: [
      {
        type: 'portal.page/project',
        properties: { path: '', component: { $codeRef: 'Machines' }, ...projectPageProperties },
      },
    ],
  };
}

function projectPageProperties(raw: unknown) {
  const result = validateManifest(raw);
  if (!result.valid) throw new Error(result.errors.join('; '));
  return result.manifest.extensions[0].properties;
}

describe('portal.page/project nav properties', () => {
  it('accepts a page without label or icon', () => {
    expect(projectPageProperties(manifest({}))).toEqual({
      path: '',
      component: { $codeRef: 'Machines' },
    });
  });

  it('keeps an optional label and icon', () => {
    expect(projectPageProperties(manifest({ label: 'Machines', icon: 'server' }))).toMatchObject({
      label: 'Machines',
      icon: 'server',
    });
  });

  it.each([
    ['an empty label', { label: '' }],
    ['an empty icon', { icon: '' }],
    ['a non-string label', { label: 3 }],
    ['a non-string icon', { icon: { name: 'server' } }],
  ])('rejects %s', (_name, props) => {
    expect(validateManifest(manifest(props)).valid).toBe(false);
  });
});

function navManifest(navProperties: Record<string, unknown>) {
  return {
    name: 'infra.example',
    version: '0.0.0',
    sdk: { name: '@datum-cloud/portal-plugin-sdk', range: '^1.0.0' },
    remoteEntry: 'remoteEntry.js',
    exposedModules: {},
    extensions: [
      {
        type: 'portal.nav/platform',
        properties: { id: 'infra', title: 'Infra', icon: 'server', path: '', ...navProperties },
      },
    ],
  };
}

function navProperties(raw: unknown) {
  const result = validateManifest(raw);
  if (!result.valid) throw new Error(result.errors.join('; '));
  return result.manifest.extensions[0].properties;
}

const contractItems = [
  { id: 'servers', title: 'Servers', icon: 'server', path: '' },
  { id: 'machines', title: 'Machines', icon: 'cpu', path: 'machines', order: 2 },
  { id: 'offerings', title: 'Offerings', path: 'offerings' },
];

describe('portal.nav/platform items', () => {
  it('accepts an entry without items, unchanged', () => {
    expect(navProperties(navManifest({}))).toEqual({
      id: 'infra',
      title: 'Infra',
      icon: 'server',
      path: '',
    });
  });

  it('keeps flat items with optional icon and order', () => {
    expect(navProperties(navManifest({ items: contractItems }))).toMatchObject({
      items: contractItems,
    });
  });

  it('accepts an empty items list', () => {
    expect(validateManifest(navManifest({ items: [] })).valid).toBe(true);
  });

  it('strips unknown keys on items, children included, like the rest of the schema', () => {
    const props = navProperties(
      navManifest({
        items: [
          { id: 'a', title: 'A', path: '', extra: true, children: [{ id: 'b', title: 'B' }] },
        ],
      })
    ) as { items: Record<string, unknown>[] };
    expect(props.items[0]).toEqual({ id: 'a', title: 'A', path: '' });
  });

  it.each([
    ['a non-array items', 'nope'],
    ['an item with an empty id', [{ id: '', title: 'A', path: '' }]],
    ['an item with an empty title', [{ id: 'a', title: '', path: '' }]],
    ['an item with an empty icon', [{ id: 'a', title: 'A', icon: '', path: '' }]],
    ['an item with a non-number order', [{ id: 'a', title: 'A', path: '', order: '1' }]],
    ['an item without a path', [{ id: 'a', title: 'A' }]],
    [
      'a parent with children instead of a path',
      [{ id: 'a', title: 'A', children: [{ id: 'b', title: 'B', path: 'b' }] }],
    ],
    [
      'duplicate item ids',
      [
        { id: 'a', title: 'A', path: '' },
        { id: 'a', title: 'A2', path: 'a2' },
      ],
    ],
  ])('rejects %s', (_name, items) => {
    expect(validateManifest(navManifest({ items })).valid).toBe(false);
  });
});
