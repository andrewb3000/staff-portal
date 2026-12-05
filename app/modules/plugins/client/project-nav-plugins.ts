/**
 * Which installed plugins get an entry in a project's left nav: any plugin
 * that declares a `portal.page/project` index page (`path: ""`), so the entry
 * always links to a page that exists. Pure and client-safe.
 */
import { getProjectPageExtensions, normalizePagePath } from './match-extension';
import type { PageProjectExtension, PublicPlugin } from '@/modules/plugins/types';

export interface ProjectNavPlugin {
  slug: string;
  displayName: string;
  /** The index page's optional nav label (see `PageProjectProperties.label`). */
  label?: string;
  /** The index page's optional lucide icon name. */
  icon?: string;
}

/** The plugin's project index page, or `undefined` when it declares none. */
export function findProjectIndexPage(
  plugin: Pick<PublicPlugin, 'manifest'>
): PageProjectExtension | undefined {
  return getProjectPageExtensions(plugin.manifest).find(
    (ext) => normalizePagePath(ext.properties.path) === ''
  );
}

/**
 * Plugins with a project index page, ordered by display name (then slug, so
 * the order is stable when two share a name). `plugins` is `usePlugins()`
 * output, which the server already limits to Ready plugins (suspended,
 * incompatible, or undiscoverable ones are never listed).
 */
export function findProjectNavPlugins(plugins: PublicPlugin[]): ProjectNavPlugin[] {
  return plugins
    .flatMap((plugin): ProjectNavPlugin[] => {
      const index = findProjectIndexPage(plugin);
      if (!index) return [];
      return [
        {
          slug: plugin.slug,
          displayName: plugin.displayName,
          label: index.properties.label,
          icon: index.properties.icon,
        },
      ];
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.slug.localeCompare(b.slug));
}
