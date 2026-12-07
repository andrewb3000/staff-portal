/**
 * Breadcrumb trails for the plugin mounts. `pluginBreadcrumbs` serves the
 * project-scoped mount (`/customers/projects/:projectName/plugins/:slug/*`);
 * `platformPluginBreadcrumbs` the platform mount (`/plugins/:slug/*`) of a
 * plugin whose nav entry lists `items`.
 *
 * The mount is one static route, so the router only knows "plugin". This
 * walks the splat one segment at a time and adds a crumb for every prefix
 * that is itself one of the plugin's `portal.page/project` paths. A plugin
 * declaring `:workloadName` and `:workloadName/instances/:instanceName` gets
 * `Workloads / my-workload / my-instance`; the literal `instances` segment
 * isn't a page, so it is skipped rather than linking to the plugin's 404.
 */
import {
  getProjectPageExtensions,
  getSubNavExtension,
  matchPluginNavItem,
  matchPluginProjectPage,
} from './match-extension';
import type { BreadcrumbOptions } from '@/components/breadcrumb/breadcrumb-provider';
import type { PublicPlugin } from '@/modules/plugins/types';
import { pluginRoutes, projectRoutes } from '@/utils/config/routes.config';
import type { ReactNode } from 'react';

export interface PluginBreadcrumbInput {
  plugin: Pick<PublicPlugin, 'displayName' | 'manifest'>;
  projectName: string;
  slug: string;
  splat?: string;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function pluginBreadcrumbs({
  plugin,
  projectName,
  slug,
  splat = '',
}: PluginBreadcrumbInput): BreadcrumbOptions[] {
  const items: BreadcrumbOptions[] = [
    { label: plugin.displayName, path: projectRoutes.plugin.mount(projectName, slug) },
  ];

  const pages = getProjectPageExtensions(plugin.manifest);
  const segments = splat.split('/').filter(Boolean);
  for (let i = 1; i <= segments.length; i++) {
    const prefix = segments.slice(0, i).join('/');
    if (!matchPluginProjectPage(pages, prefix)) continue;
    items.push({
      label: decodeSegment(segments[i - 1]),
      path: projectRoutes.plugin.page(projectName, slug, prefix),
    });
  }

  return items;
}

export interface PlatformPluginBreadcrumbInput {
  plugin: Pick<PublicPlugin, 'manifest'>;
  slug: string;
  splat?: string;
  /** The crumb above the plugin: the section its nav entry lives in (Operations). */
  sectionLabel: ReactNode;
}

/**
 * Trail for a platform plugin page when its nav entry lists `items`:
 * section / nav entry / active item, the same three levels the Operations
 * rail shows. E.g. `Operations / Infrastructure / Inventory` on `inventory`
 * and every page below it; the active item follows `matchPluginNavItem`, so
 * the mount-root item names any page no other item covers.
 *
 * Returns `undefined` when no nav extension declares `items`; the mount then
 * keeps its plain display-name crumb.
 */
export function platformPluginBreadcrumbs({
  plugin,
  slug,
  splat = '',
  sectionLabel,
}: PlatformPluginBreadcrumbInput): BreadcrumbOptions[] | undefined {
  const ext = getSubNavExtension(plugin.manifest);
  if (!ext) return undefined;

  const match = matchPluginNavItem(ext.properties.items ?? [], splat);
  return [
    { label: sectionLabel, clickable: false },
    { label: ext.properties.title, path: pluginRoutes.navPath(slug, ext.properties.path) },
    ...(match ? [{ label: match.title, path: pluginRoutes.navPath(slug, match.path) }] : []),
  ];
}
