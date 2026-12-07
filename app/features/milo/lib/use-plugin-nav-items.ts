/**
 * Resolves `portal.nav/platform` plugin extensions into nav sub-items for the
 * Operations section — `NAV_SECTIONS` (nav-config.ts) is a static,
 * compile-time array, but plugin nav entries only exist at runtime, discovered
 * via `usePlugins()`. Every platform-wide plugin lands under Operations
 * rather than minting its own top-level section — keeps the navbar bounded
 * regardless of how many plugins get installed.
 */
import type { NavSubItem } from './nav-config';
import { resolvePluginIcon } from '@/modules/plugins/client/icon-map';
import { getNavExtensions, sortNavItems } from '@/modules/plugins/client/match-extension';
import { usePlugins } from '@/modules/plugins/client/use-plugins';
import type { NavPlatformItem, PublicPlugin } from '@/modules/plugins/types';
import { pluginRoutes } from '@/utils/config/routes.config';
import { useMemo } from 'react';

function childNavItem(slug: string, item: NavPlatformItem): NavSubItem {
  return {
    label: item.title,
    href: pluginRoutes.navPath(slug, item.path),
    icon: resolvePluginIcon(item.icon),
  };
}

/**
 * One Operations item per nav extension. Without `items` it is a plain link
 * to the entry's `path`, as before. With `items` it is a collapsible parent
 * (D1) whose children are the items: `match` spans the whole plugin mount so
 * the row and the Operations section stay active on every plugin page, and
 * `href` keeps the entry's `path` for the top-bar dropdown, which lists the
 * entry as a link. The rail picks the active child by longest prefix, so the
 * mount-root item (`href` = the mount) only wins when no other child matches.
 */
export function toPluginNavItems(plugin: PublicPlugin): NavSubItem[] {
  return getNavExtensions(plugin.manifest).map((ext) => {
    const item: NavSubItem = {
      label: ext.properties.title,
      href: pluginRoutes.navPath(plugin.slug, ext.properties.path),
      icon: resolvePluginIcon(ext.properties.icon),
    };
    const items = ext.properties.items ?? [];
    if (items.length === 0) return item;

    return {
      ...item,
      match: pluginRoutes.mount(plugin.slug),
      children: sortNavItems(items).map((child) => childNavItem(plugin.slug, child)),
    };
  });
}

/** Plugin-contributed Operations nav items, discovery best-effort (empty on failure). */
export function usePluginNavItems(): NavSubItem[] {
  const { data: plugins = [] } = usePlugins();

  return useMemo(() => plugins.flatMap(toPluginNavItems), [plugins]);
}
