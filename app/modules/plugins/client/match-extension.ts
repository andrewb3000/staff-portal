/**
 * Pure extension selection + path matching — CLIENT-SAFE, no React, no side
 * effects. Ported from cloud-portal, adapted for staff-portal's extension
 * types (`portal.nav/platform` / `portal.page/platform` /
 * `portal.resource/platform` / `portal.page/project` — see `types.ts`); no
 * card extension exists yet.
 *
 * A plugin mount receives a splat (`*`) path relative to its mount root and
 * must decide which `portal.page/platform` or `portal.page/project`
 * extension renders. Matching, param extraction, and specificity ranking are
 * delegated to react-router's own matcher (`matchRoutes`) so plugin paths
 * resolve with exactly the same semantics as host routes — `:params` and
 * nested segments included.
 *
 * `portal.resource/platform` extensions don't need path matching at all — the
 * host reads the flat list directly (see `getResourceExtensions`, used by
 * `app/routes/customer/resource/index.tsx`) since there's no plugin-rendered
 * page for them to match into.
 */
import {
  EXTENSION_NAV_PLATFORM,
  EXTENSION_PAGE_PLATFORM,
  EXTENSION_PAGE_PROJECT,
  EXTENSION_PAGE_SERVICE,
  EXTENSION_RESOURCE_PLATFORM,
  type NavPlatformExtension,
  type NavPlatformItem,
  type PagePlatformExtension,
  type PageProjectExtension,
  type PageServiceExtension,
  type PluginExtension,
  type PublicPlugin,
  type ResourcePlatformExtension,
} from '@/modules/plugins/types';
import { matchRoutes, type RouteObject } from 'react-router';

/**
 * The browser-safe manifest projection served on `PublicPlugin` — the same
 * shape the mount loader and `GET /api/plugins` return. Omits `sdk` (host-side
 * concern) but carries everything the client runtime renders from:
 * `remoteEntry`, `exposedModules`, and `extensions`.
 */
export type ClientPluginManifest = PublicPlugin['manifest'];

/** Result of matching a splat path against the plugin's page extensions. */
export interface PageMatch {
  page: PagePlatformExtension;
  params: Record<string, string | undefined>;
}

/** Result of matching a splat path against the plugin's project-page extensions. */
export interface ProjectPageMatch {
  page: PageProjectExtension;
  params: Record<string, string | undefined>;
}

/** Result of matching a splat path against the plugin's service-page extensions. */
export interface ServicePageMatch {
  page: PageServiceExtension;
  params: Record<string, string | undefined>;
}

// The manifest is schema-validated server-side before it reaches the browser
// (see app/modules/plugins/manifest.schema.ts), so these guards only narrow the
// discriminated union — they are not defending against malformed data.
function isPageExtension(ext: PluginExtension): ext is PagePlatformExtension {
  return ext.type === EXTENSION_PAGE_PLATFORM;
}
function isNavExtension(ext: PluginExtension): ext is NavPlatformExtension {
  return ext.type === EXTENSION_NAV_PLATFORM;
}
function isResourceExtension(ext: PluginExtension): ext is ResourcePlatformExtension {
  return ext.type === EXTENSION_RESOURCE_PLATFORM;
}
function isProjectPageExtension(ext: PluginExtension): ext is PageProjectExtension {
  return ext.type === EXTENSION_PAGE_PROJECT;
}
function isServicePageExtension(ext: PluginExtension): ext is PageServiceExtension {
  return ext.type === EXTENSION_PAGE_SERVICE;
}

/** Extract the `portal.page/platform` extensions from a manifest. */
export function getPageExtensions(manifest: ClientPluginManifest): PagePlatformExtension[] {
  return manifest.extensions.filter(isPageExtension);
}

/** Extract the `portal.page/project` extensions from a manifest. */
export function getProjectPageExtensions(manifest: ClientPluginManifest): PageProjectExtension[] {
  return manifest.extensions.filter(isProjectPageExtension);
}

/** Extract the `portal.page/service` extensions from a manifest. */
export function getServicePageExtensions(manifest: ClientPluginManifest): PageServiceExtension[] {
  return manifest.extensions.filter(isServicePageExtension);
}

/** Extract the `portal.nav/platform` extensions, sorted by `order` then title. */
export function getNavExtensions(manifest: ClientPluginManifest): NavPlatformExtension[] {
  return manifest.extensions.filter(isNavExtension).sort(byOrderThenTitle);
}

/**
 * The nav extension whose `items` name the plugin's pages: the first (by
 * `order`, then title) `portal.nav/platform` extension with at least one
 * item. `undefined` when none declares `items`.
 */
export function getSubNavExtension(
  manifest: ClientPluginManifest
): NavPlatformExtension | undefined {
  return getNavExtensions(manifest).find((ext) => (ext.properties.items?.length ?? 0) > 0);
}

/**
 * A nav extension's `items` in rail order: items with an `order` first,
 * ascending; the rest after them in declared order.
 */
export function sortNavItems(items: readonly NavPlatformItem[]): NavPlatformItem[] {
  const rank = (item: NavPlatformItem): number => item.order ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/**
 * How specifically a sub-nav `path` matches a splat: the path's length when
 * the splat is that page or below it, `0` for the mount root (`""`, which
 * matches every page), `-1` for no match.
 */
function navPathScore(path: string, splat: string): number {
  const prefix = normalizePagePath(path);
  if (prefix === '') return 0;
  return splat === prefix || splat.startsWith(`${prefix}/`) ? prefix.length : -1;
}

/**
 * Which nav item a splat (the path under the plugin mount) belongs to. An
 * item is active on its page and every page below it; the most specific path
 * wins. The mount-root item (`path: ""`) scores lowest, so it is active only
 * when no other item matches. `null` when no item matches (no root item and
 * no matching path). The same rule the rail applies through
 * `resolveActiveSubNavItem`'s longest prefix.
 */
export function matchPluginNavItem(
  items: readonly NavPlatformItem[],
  splat: string
): NavPlatformItem | null {
  const target = normalizePagePath(splat);
  const best = items.reduce<{ item: NavPlatformItem | null; score: number }>(
    (acc, item) => {
      const score = navPathScore(item.path, target);
      return score > acc.score ? { item, score } : acc;
    },
    { item: null, score: -1 }
  );
  return best.item;
}

/** Extract the `portal.resource/platform` extensions, sorted by label. */
export function getResourceExtensions(manifest: ClientPluginManifest): ResourcePlatformExtension[] {
  return manifest.extensions
    .filter(isResourceExtension)
    .sort((a, b) => a.properties.label.localeCompare(b.properties.label));
}

function byOrderThenTitle(
  a: { properties: { order?: number; title: string } },
  b: { properties: { order?: number; title: string } }
): number {
  const orderA = a.properties.order ?? Number.MAX_SAFE_INTEGER;
  const orderB = b.properties.order ?? Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) return orderA - orderB;
  return a.properties.title.localeCompare(b.properties.title);
}

/**
 * Normalize a plugin-declared page path into a react-router route path.
 * Plugin paths are relative to the mount, so leading/trailing slashes are
 * stripped; an empty path (the plugin's index page) becomes the mount root.
 */
export function normalizePagePath(path: string): string {
  return path.replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Whether a `portal.page/service` extension is the reserved Overview
 * override (see the `path: ""` convention on `PageServiceExtension` in
 * `../types.ts`). Normalizes first so a plugin declaring `path: "/"` is
 * treated identically to `path: ""` — the same as `normalizePagePath` +
 * `matchRoutes` already treat them for actual route matching. Every call
 * site that special-cases the override (the tab strip, the mount outlet,
 * the Overview route's own lookup) should go through this rather than a raw
 * `path === ''` check, so they can't silently disagree on edge cases.
 */
export function isOverviewOverrideExtension(ext: PageServiceExtension): boolean {
  return normalizePagePath(ext.properties.path) === '';
}

/** Normalize the incoming splat into an absolute pathname for matching. */
function normalizeSplat(splat: string): string {
  const trimmed = splat.replace(/^\/+/, '').replace(/\/+$/, '');
  return `/${trimmed}`;
}

/**
 * Match a splat path (the `*` segment under the mount) against a plugin's page
 * extensions. Returns the most-specific matching page plus its extracted
 * params, or `null` when nothing matches (the mount then renders in-app 404).
 *
 * Ranking, param extraction, and `:param` / nested-segment semantics are all
 * react-router's — we build a flat route list keyed by index and let
 * `matchRoutes` pick the winner, then map the winning route id back to the
 * originating extension.
 */
export function matchPluginPage(pages: PagePlatformExtension[], splat: string): PageMatch | null {
  return matchPages(pages, splat);
}

/** Same matching semantics as {@link matchPluginPage}, for `portal.page/project` extensions. */
export function matchPluginProjectPage(
  pages: PageProjectExtension[],
  splat: string
): ProjectPageMatch | null {
  return matchPages(pages, splat);
}

/** Same matching semantics as {@link matchPluginPage}, for `portal.page/service` extensions. */
export function matchPluginServicePage(
  pages: PageServiceExtension[],
  splat: string
): ServicePageMatch | null {
  return matchPages(pages, splat);
}

function matchPages<T extends { properties: { path: string } }>(
  pages: T[],
  splat: string
): { page: T; params: Record<string, string | undefined> } | null {
  if (pages.length === 0) return null;

  const routes: RouteObject[] = pages.map((page, index) => ({
    id: String(index),
    path: normalizePagePath(page.properties.path),
  }));

  const matches = matchRoutes(routes, normalizeSplat(splat));
  if (!matches || matches.length === 0) return null;

  // Flat routes yield a single match; take the deepest to be safe.
  const winner = matches[matches.length - 1];
  const index = Number(winner.route.id);
  const page = pages[index];
  if (!page) return null;

  return { page, params: winner.params };
}
