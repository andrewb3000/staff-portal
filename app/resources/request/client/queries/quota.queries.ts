import {
  featureFlagRegistrationListQuery,
  listOrgQuotaBuckets,
  listOrgQuotaGrants,
  listProjectQuotaBuckets,
  listProjectQuotaGrants,
  orgQuotaBucketListQuery,
  orgQuotaGrantCreateMutation,
  orgQuotaGrantDeleteMutation,
  orgQuotaGrantListQuery,
  projectQuotaBucketListQuery,
  projectQuotaGrantCreateMutation,
  projectQuotaGrantDeleteMutation,
  projectQuotaGrantListQuery,
  resourceRegistrationListQuery,
} from '../apis/quota.api';
import { ListQueryParams } from '@/resources/schemas';
import type { ComMiloapisQuotaV1Alpha1ResourceGrant } from '@openapi/quota.miloapis.com/v1alpha1';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const quotaQueryKeys = {
  organizations: {
    buckets: {
      all: (orgName: string) => ['organizations', orgName, 'quota', 'buckets'] as const,
      list: (orgName: string, params?: ListQueryParams) =>
        ['organizations', orgName, 'quota', 'buckets', 'list', params] as const,
      /** Gateway list, with display names and service groups. */
      enriched: (orgName: string) =>
        ['organizations', orgName, 'quota', 'buckets', 'enriched'] as const,
    },
    grants: {
      all: (orgName: string) => ['organizations', orgName, 'quota', 'grants'] as const,
      list: (orgName: string, params?: ListQueryParams) =>
        ['organizations', orgName, 'quota', 'grants', 'list', params] as const,
      /** Gateway list, with display names and service groups. */
      enriched: (orgName: string) =>
        ['organizations', orgName, 'quota', 'grants', 'enriched'] as const,
    },
  },
  projects: {
    buckets: {
      all: (projectName: string) => ['projects', projectName, 'quota', 'buckets'] as const,
      list: (projectName: string, params?: ListQueryParams) =>
        ['projects', projectName, 'quota', 'buckets', 'list', params] as const,
      /** Gateway list, with display names and service groups. */
      enriched: (projectName: string) =>
        ['projects', projectName, 'quota', 'buckets', 'enriched'] as const,
    },
    grants: {
      all: (projectName: string) => ['projects', projectName, 'quota', 'grants'] as const,
      list: (projectName: string, params?: ListQueryParams) =>
        ['projects', projectName, 'quota', 'grants', 'list', params] as const,
      /** Gateway list, with display names and service groups. */
      enriched: (projectName: string) =>
        ['projects', projectName, 'quota', 'grants', 'enriched'] as const,
    },
  },
  featureFlags: {
    registrations: {
      all: ['quota', 'feature-flags', 'registrations'] as const,
      list: (params?: ListQueryParams) =>
        ['quota', 'feature-flags', 'registrations', 'list', params] as const,
    },
  },
  registrations: {
    all: ['quota', 'registrations'] as const,
    list: (params?: ListQueryParams) => ['quota', 'registrations', 'list', params] as const,
  },
};

export const useOrgQuotaBucketListQuery = (orgName: string, params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.organizations.buckets.list(orgName, params),
    queryFn: () => orgQuotaBucketListQuery(orgName, params),
    enabled: Boolean(orgName),
    staleTime: 60 * 1000,
  });
};

export const useProjectQuotaBucketListQuery = (projectName: string, params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.projects.buckets.list(projectName, params),
    queryFn: () => projectQuotaBucketListQuery(projectName, params),
    enabled: Boolean(projectName),
    staleTime: 60 * 1000,
  });
};

export const useOrgQuotaGrantListQuery = (orgName: string, params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.organizations.grants.list(orgName, params),
    queryFn: () => orgQuotaGrantListQuery(orgName, params),
    enabled: Boolean(orgName),
    staleTime: 60 * 1000,
  });
};

export const useProjectQuotaGrantListQuery = (projectName: string, params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.projects.grants.list(projectName, params),
    queryFn: () => projectQuotaGrantListQuery(projectName, params),
    enabled: Boolean(projectName),
    staleTime: 60 * 1000,
  });
};

// Gateway-enriched quota lists (display names, descriptions and service
// groups resolved server-side). Used by the Usage and Grants tables and the
// project overview's quota card. Keyed under `buckets.all` / `grants.all`, so
// the grant mutations below refresh them too.
export const useOrgQuotaBucketsEnrichedQuery = (orgName: string) => {
  return useQuery({
    queryKey: quotaQueryKeys.organizations.buckets.enriched(orgName),
    queryFn: () => listOrgQuotaBuckets(orgName),
    enabled: Boolean(orgName),
    staleTime: 60 * 1000,
  });
};

export const useProjectQuotaBucketsEnrichedQuery = (projectName: string) => {
  return useQuery({
    queryKey: quotaQueryKeys.projects.buckets.enriched(projectName),
    queryFn: () => listProjectQuotaBuckets(projectName),
    enabled: Boolean(projectName),
    staleTime: 60 * 1000,
  });
};

export const useOrgQuotaGrantsEnrichedQuery = (orgName: string) => {
  return useQuery({
    queryKey: quotaQueryKeys.organizations.grants.enriched(orgName),
    queryFn: () => listOrgQuotaGrants(orgName),
    enabled: Boolean(orgName),
    staleTime: 60 * 1000,
  });
};

export const useProjectQuotaGrantsEnrichedQuery = (projectName: string) => {
  return useQuery({
    queryKey: quotaQueryKeys.projects.grants.enriched(projectName),
    queryFn: () => listProjectQuotaGrants(projectName),
    enabled: Boolean(projectName),
    staleTime: 60 * 1000,
  });
};

// Feature flags are surfaced as ResourceRegistrations labeled
// `app.kubernetes.io/component=feature-flags`. The list is cluster-scoped
// (registrations are shared across all orgs) — per-org enablement state is
// derived from the AllowanceBucket / ResourceGrant lists above.
export const useFeatureFlagRegistrationListQuery = (params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.featureFlags.registrations.list(params),
    queryFn: () => featureFlagRegistrationListQuery(params),
    staleTime: 60 * 1000,
  });
};

// All ResourceRegistrations (cluster-scoped, platform-root). The Quotas page
// joins these to AllowanceBuckets by resourceType for display names + grouping.
export const useResourceRegistrationListQuery = (params?: ListQueryParams) => {
  return useQuery({
    queryKey: quotaQueryKeys.registrations.list(params),
    queryFn: () => resourceRegistrationListQuery(params),
    staleTime: 5 * 60 * 1000,
  });
};

// Brief wait before invalidating after a grant create/delete: the
// AllowanceBucket controller reconciles asynchronously, so an immediate
// refetch usually comes back with stale state.
const GRANT_RECONCILE_WAIT_MS = 1000;

async function invalidateOrgQuotaState(queryClient: QueryClient, orgName: string) {
  await new Promise((resolve) => setTimeout(resolve, GRANT_RECONCILE_WAIT_MS));
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: quotaQueryKeys.organizations.buckets.all(orgName) }),
    queryClient.invalidateQueries({ queryKey: quotaQueryKeys.organizations.grants.all(orgName) }),
  ]);
}

async function invalidateProjectQuotaState(queryClient: QueryClient, projectName: string) {
  await new Promise((resolve) => setTimeout(resolve, GRANT_RECONCILE_WAIT_MS));
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: quotaQueryKeys.projects.buckets.all(projectName) }),
    queryClient.invalidateQueries({ queryKey: quotaQueryKeys.projects.grants.all(projectName) }),
  ]);
}

export const useOrgQuotaGrantCreateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orgName,
      namespace,
      payload,
      annotations,
    }: {
      orgName: string;
      /** Defaults to the org's namespace. */
      namespace?: string;
      payload: ComMiloapisQuotaV1Alpha1ResourceGrant['spec'];
      annotations?: Record<string, string>;
    }) => orgQuotaGrantCreateMutation(orgName, namespace, payload, annotations),
    onSuccess: async (_, variables) => {
      await invalidateOrgQuotaState(queryClient, variables.orgName);
    },
  });
};

export const useOrgQuotaGrantDeleteMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      orgName,
      name,
      namespace,
    }: {
      orgName: string;
      name: string;
      namespace: string;
    }) => orgQuotaGrantDeleteMutation(orgName, name, namespace),
    onSuccess: async (_, variables) => {
      await invalidateOrgQuotaState(queryClient, variables.orgName);
    },
  });
};

export const useProjectQuotaGrantCreateMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectName,
      namespace,
      payload,
    }: {
      projectName: string;
      /** Defaults to milo-system. */
      namespace?: string;
      payload: ComMiloapisQuotaV1Alpha1ResourceGrant['spec'];
    }) => projectQuotaGrantCreateMutation(projectName, namespace, payload),
    onSuccess: async (_, variables) => {
      await invalidateProjectQuotaState(queryClient, variables.projectName);
    },
  });
};

export const useProjectQuotaGrantDeleteMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      projectName,
      name,
      namespace,
    }: {
      projectName: string;
      name: string;
      namespace: string;
    }) => projectQuotaGrantDeleteMutation(projectName, name, namespace),
    onSuccess: async (_, variables) => {
      await invalidateProjectQuotaState(queryClient, variables.projectName);
    },
  });
};
