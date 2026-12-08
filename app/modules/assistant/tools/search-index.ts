import { datumPost } from './api-helpers';

const SEARCH_PATH = '/apis/search.miloapis.com/v1alpha1/resourcesearchqueries';

export const SEARCH_LIMIT = 20;

const TARGETS = {
  User: { group: 'iam.miloapis.com', version: 'v1alpha1', kind: 'User' },
  Organization: {
    group: 'resourcemanager.miloapis.com',
    version: 'v1alpha1',
    kind: 'Organization',
  },
  Project: { group: 'resourcemanager.miloapis.com', version: 'v1alpha1', kind: 'Project' },
} as const;

export type SearchKind = keyof typeof TARGETS;

export interface SearchHit {
  relevanceScore?: number;
  resource: any;
  tenant?: { name?: string; type?: string };
}

const byRelevance = (a: SearchHit, b: SearchHit): number =>
  (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);

/**
 * Searches the platform search index for one kind, best match first. The index
 * matches on a resource's names and text fields (display names, emails), where
 * a fieldSelector only matches exact values.
 */
export async function searchIndex(
  kind: SearchKind,
  query: string,
  token: string,
  limit: number = SEARCH_LIMIT
): Promise<{ hits: SearchHit[] } | { error: string }> {
  const result = await datumPost(
    SEARCH_PATH,
    {
      apiVersion: 'search.miloapis.com/v1alpha1',
      kind: 'ResourceSearchQuery',
      metadata: { name: `assistant-${kind.toLowerCase()}s-${Date.now()}` },
      spec: { query, limit, targetResources: [TARGETS[kind]] },
    },
    token
  );
  if (result?.error) return { error: result.error };
  const hits: SearchHit[] = Array.isArray(result?.status?.results) ? result.status.results : [];
  return { hits: hits.filter((hit) => hit?.resource).sort(byRelevance) };
}
