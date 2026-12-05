/**
 * Plugin-contributed entries for a project's left nav. Pure (no hooks) so
 * `useEntityNav` can call it from a memo and tests can call it directly.
 */
import { type EntityNav, type NavSubItem } from './nav-config';
import { resolvePluginIcon } from '@/modules/plugins/client/icon-map';
import { findProjectNavPlugins } from '@/modules/plugins/client/project-nav-plugins';
import { findWorkloadListPluginSlug } from '@/modules/plugins/client/workload-plugin';
import type { PublicPlugin } from '@/modules/plugins/types';
import { ENTITY_ICONS } from '@/utils/config/icons.config';
import { projectRoutes } from '@/utils/config/routes.config';

/**
 * Compute keeps its fixed shape (Compute > Workloads, workload icon), gated on
 * `findWorkloadListPluginSlug`, matching the tab the pre-migration
 * `EntityTab[]` had.
 */
function computeItem(projectName: string, slug: string): NavSubItem {
  const mount = projectRoutes.plugin.mount(projectName, slug);
  return {
    label: 'Compute',
    icon: ENTITY_ICONS.workload,
    match: mount,
    children: [{ label: 'Workloads', href: mount }],
  };
}

/**
 * Every other plugin with a project index page: headed by its display name.
 * With an index `label`, a group whose one child is that label (like
 * Compute > Workloads); without one, a single link. Either way `match` is the
 * mount, so every page under it highlights the entry.
 */
function pluginItem(
  projectName: string,
  plugin: { slug: string; displayName: string; label?: string; icon?: string }
): NavSubItem {
  const mount = projectRoutes.plugin.mount(projectName, plugin.slug);
  const icon = resolvePluginIcon(plugin.icon);
  if (plugin.label) {
    return {
      label: plugin.displayName,
      icon,
      match: mount,
      children: [{ label: plugin.label, href: mount }],
    };
  }
  return { label: plugin.displayName, icon, href: mount, match: mount };
}

/** Compute (if served) first, then other project plugins by display name. */
export function projectPluginNavItems(projectName: string, plugins: PublicPlugin[]): NavSubItem[] {
  const workloadSlug = findWorkloadListPluginSlug(plugins);
  const items: NavSubItem[] = [];
  if (workloadSlug) items.push(computeItem(projectName, workloadSlug));
  for (const plugin of findProjectNavPlugins(plugins)) {
    if (plugin.slug === workloadSlug) continue;
    items.push(pluginItem(projectName, plugin));
  }
  return items;
}

/** Splice the plugin entries in right after Domains. */
export function withProjectPluginNav(
  nav: EntityNav,
  projectName: string,
  plugins: PublicPlugin[]
): EntityNav {
  const pluginItems = projectPluginNavItems(projectName, plugins);
  if (pluginItems.length === 0) return nav;

  const domainsHref = projectRoutes.domain.list(projectName);
  return {
    ...nav,
    groups: nav.groups.map((group) => {
      const domainsIndex = group.items.findIndex((item) => item.href === domainsHref);
      if (domainsIndex === -1) return group;
      const items = [...group.items];
      items.splice(domainsIndex + 1, 0, ...pluginItems);
      return { ...group, items };
    }),
  };
}
