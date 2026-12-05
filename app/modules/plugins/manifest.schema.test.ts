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
