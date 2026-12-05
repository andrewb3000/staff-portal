import { type EntityNav } from './nav-config';
import { withProjectPluginNav } from './project-plugin-nav';
import { usePlugins } from '@/modules/plugins/client/use-plugins';
import type { PublicPlugin } from '@/modules/plugins/types';
import { useMemo } from 'react';
import { useMatches } from 'react-router';

/**
 * Route handle contract for an entity detail route (see `EntityNav` in
 * `nav-config.ts`). `handle` is module scope and cannot call hooks, so
 * `entityNav` is a plain function of the route's loader data and URL params
 * — both already resolved by the time `useMatches()` runs.
 */
export interface RouteHandleWithEntityNav {
  entityNav?: (data: any, params: Record<string, string | undefined>) => EntityNav;
}

/** `id` given to project's entity detail route in routes.ts — the one entity nav with a hook-derived entry. */
const PROJECT_ROUTE_ID = 'project-detail';

/** Stable fallback while plugins load or fail, so the memo below doesn't rebuild every render. */
const NO_PLUGINS: PublicPlugin[] = [];

/**
 * Resolve the active route's entity nav, if any.
 *
 * Walks `useMatches()` in reverse (deepest match first) and returns the first
 * `handle.entityNav`, invoked with that match's loader data and params — a
 * nested entity route overrides its parent's entity nav. Returns `undefined`
 * off entity detail routes, so callers fall back to the section rail
 * (`section?.subNav`).
 *
 * Hook-derived entries (project's plugin entries such as Compute, see
 * `withProjectPluginNav`) can't be built inside a `handle` — `handle`
 * is module scope and can't call hooks. Mirroring `useNavSections()`'s
 * `usePluginNavItems()` precedent, this hook calls `usePlugins()`
 * unconditionally so per-entity injection has a hook call already in place,
 * with no conditional hook and no rules-of-hooks hazard.
 */
export function useEntityNav(): EntityNav | undefined {
  const matches = useMatches();
  const { data: plugins = NO_PLUGINS } = usePlugins();

  return useMemo(() => {
    const match = [...matches]
      .reverse()
      .find((m) => (m.handle as RouteHandleWithEntityNav | undefined)?.entityNav);
    if (!match) return undefined;
    const handle = match.handle as RouteHandleWithEntityNav;
    const nav = handle.entityNav?.(match.loaderData, match.params);
    if (!nav) return undefined;

    if (match.id === PROJECT_ROUTE_ID) {
      const projectName = (match.params as Record<string, string | undefined>).projectName ?? '';
      return withProjectPluginNav(nav, projectName, plugins);
    }

    return nav;
  }, [matches, plugins]);
}
