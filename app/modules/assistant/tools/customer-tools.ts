import { datumGet } from './api-helpers';
import { projectDisplayName } from './display-name';
import { SEARCH_LIMIT, searchIndex } from './search-index';
import { tool } from 'ai';
import { z } from 'zod';

interface CustomerToolDeps {
  accessToken: string;
}

const RESOURCE_MANAGER = '/apis/resourcemanager.miloapis.com/v1alpha1';

/** A Kubernetes resource name: worth an exact lookup when the index finds nothing. */
const RESOURCE_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

/** Platform user IDs are the identity provider's numeric IDs. */
const USER_ID = /^\d+$/;

const toUserResult = (u: any) => ({
  name: u?.metadata?.name,
  email: u?.spec?.email,
  givenName: u?.spec?.givenName,
  familyName: u?.spec?.familyName,
  platformAccess: u?.status?.platformAccess,
  url: `/customers/users/${encodeURIComponent(u?.metadata?.name ?? '')}`,
});

type Condition = { type?: string; status?: string; reason?: string };

const findCondition = (resource: any, type: string): Condition | undefined =>
  (resource?.status?.conditions as Condition[] | undefined)?.find((c) => c.type === type);

export interface OrganizationResult {
  name: string;
  displayName: string;
  businessName: string | null;
  type: string | null;
  onboardingComplete: boolean | null;
  onboardingReason: string | null;
  ready: boolean | null;
  url: string;
}

const conditionIsTrue = (condition: Condition | undefined): boolean | null =>
  condition ? condition.status === 'True' : null;

export const toOrganizationResult = (org: any): OrganizationResult => {
  const name: string = org?.metadata?.name ?? '';
  const onboarding = findCondition(org, 'OnboardingComplete');
  return {
    name,
    displayName: org?.metadata?.annotations?.['kubernetes.io/display-name'] || name,
    businessName: org?.spec?.contactInfo?.businessName?.trim() || null,
    type: org?.spec?.type ?? null,
    onboardingComplete: conditionIsTrue(onboarding),
    onboardingReason: onboarding?.reason ?? null,
    ready: conditionIsTrue(findCondition(org, 'Ready')),
    url: `/customers/organizations/${encodeURIComponent(name)}`,
  };
};

export const toProjectResult = (project: any) => {
  const name: string = project?.metadata?.name ?? '';
  const orgName: string | null = project?.spec?.ownerRef?.name ?? null;
  return {
    name,
    displayName: projectDisplayName(project?.metadata),
    orgName,
    orgUrl: orgName ? `/customers/organizations/${encodeURIComponent(orgName)}` : null,
    ready: conditionIsTrue(findCondition(project, 'Ready')),
    url: `/customers/projects/${encodeURIComponent(name)}`,
  };
};

const stripPrefix = (value: string, prefix: string): string =>
  value.startsWith(prefix) ? value.slice(prefix.length) : value;

/**
 * Finds organizations or projects in the search index (names, display names,
 * company names), best match first. When the index finds nothing, or can't be
 * read, a query that looks like a resource name is tried as an exact ID.
 */
async function searchResourceManager(
  kind: 'Organization' | 'Project',
  query: string,
  token: string
): Promise<{ resources: any[] } | { error: string }> {
  const trimmed = query.trim();
  const search = await searchIndex(kind, trimmed, token);
  if ('hits' in search && search.hits.length > 0) {
    return { resources: search.hits.map((hit) => hit.resource) };
  }

  const id = stripPrefix(trimmed, kind === 'Organization' ? 'organizations/' : 'projects/');
  if (!RESOURCE_NAME.test(id)) return 'error' in search ? search : { resources: [] };

  const plural = kind === 'Organization' ? 'organizations' : 'projects';
  const exact = await datumGet(`${RESOURCE_MANAGER}/${plural}/${id}`, token);
  if (!exact?.error) return { resources: [exact] };
  // A 404 means no such ID. Any other failure, or an index that couldn't be
  // read, goes back to the assistant rather than reading as "no results".
  if ('error' in search) return search;
  return exact.status === 404 ? { resources: [] } : { error: exact.error };
}

/** Organizations matching a name, display name, company name or ID, best match first. */
export async function findOrganizations(
  query: string,
  token: string
): Promise<{ results: OrganizationResult[] } | { error: string }> {
  const found = await searchResourceManager('Organization', query, token);
  return 'error' in found ? found : { results: found.resources.map(toOrganizationResult) };
}

/**
 * A membership's user. The membership status usually carries the user's email and
 * name; when it doesn't, the user is read from the users API.
 */
async function toMember(membership: any, token: string) {
  const userName: string = membership?.spec?.userRef?.name ?? '';
  const cached = membership?.status?.user;
  const user =
    cached?.email || !userName
      ? null
      : await datumGet(
          `/apis/iam.miloapis.com/v1alpha1/users/${encodeURIComponent(userName)}`,
          token
        );
  const readUser = user && !user.error ? user : null;
  return {
    userName,
    email: cached?.email ?? readUser?.spec?.email ?? null,
    givenName: cached?.givenName ?? readUser?.spec?.givenName ?? null,
    familyName: cached?.familyName ?? readUser?.spec?.familyName ?? null,
    roles: ((membership?.spec?.roles ?? []) as Array<{ name?: string }>)
      .map((role) => role.name)
      .filter(Boolean),
    ...(user?.error ? { userError: user.error } : {}),
    url: `/customers/users/${encodeURIComponent(userName)}`,
  };
}

export type OrganizationMember = Awaited<ReturnType<typeof toMember>>;

/** An organization's members, each with their user's email, name and roles. */
export async function listOrganizationMembers(
  orgName: string,
  token: string
): Promise<{ members: OrganizationMember[] } | { error: string }> {
  const name = stripPrefix(orgName, 'organizations/');
  const result = await datumGet(
    `${RESOURCE_MANAGER}/organizations/${name}/control-plane/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships`,
    token
  );
  if (result?.error) return { error: result.error };
  const items: any[] = Array.isArray(result?.items) ? result.items : [];
  return { members: await Promise.all(items.map((m) => toMember(m, token))) };
}

export function createCustomerTools({ accessToken }: CustomerToolDeps) {
  return {
    searchUsers: tool({
      description:
        'Search for platform users by email, name, or ID.' +
        ' Call this when the operator asks about a specific user or wants to find users.',
      inputSchema: z.object({
        query: z.string().describe('Search query (email, name, or user ID)'),
      }),
      execute: async ({ query }: { query: string }) => {
        const trimmed = query.trim();

        // An exact email or user ID is answered straight from the users API,
        // which is authoritative and carries status. Anything else (a name,
        // part of an email) goes to the search index, which matches on name
        // and email fields; so does an exact lookup that finds nobody.
        const exactSelector = trimmed.includes('@')
          ? `spec.email=${trimmed}`
          : USER_ID.test(trimmed)
            ? `metadata.name=${trimmed}`
            : undefined;

        if (exactSelector) {
          const result = await datumGet(
            `/apis/iam.miloapis.com/v1alpha1/users?fieldSelector=${encodeURIComponent(exactSelector)}&limit=${SEARCH_LIMIT}`,
            accessToken
          );
          if (result.error) return result;
          const items = Array.isArray(result?.items) ? result.items : [];
          if (items.length > 0) return { results: items.map(toUserResult), query };
        }

        const search = await searchIndex('User', trimmed, accessToken);
        if ('error' in search) return search;
        return {
          results: search.hits.map((hit) => toUserResult(hit.resource)),
          query,
        };
      },
    }),

    searchOrganizations: tool({
      description:
        'Search for organizations by name, display name, company name or ID, best match first.' +
        ' Partial names work. Each result carries its display name, company, type (Personal or' +
        ' Standard) and whether onboarding is complete.' +
        ' Call this when the operator names an organization or a company.',
      inputSchema: z.object({
        query: z.string().describe('Search query (org name, display name, company name or ID)'),
      }),
      execute: async ({ query }: { query: string }) => {
        const found = await findOrganizations(query, accessToken);
        return 'error' in found ? found : { results: found.results, query };
      },
    }),

    searchProjects: tool({
      description:
        'Search for projects by name, display name or ID, best match first.' +
        ' Partial names work. Each result carries the organization that owns it.' +
        ' Call this when the operator names a project.',
      inputSchema: z.object({
        query: z.string().describe('Search query (project name, display name or ID)'),
      }),
      execute: async ({ query }: { query: string }) => {
        const found = await searchResourceManager('Project', query, accessToken);
        return 'error' in found ? found : { results: found.resources.map(toProjectResult), query };
      },
    }),

    listUsers: tool({
      description:
        'List platform users with optional filters.' +
        ' Use this to browse users or filter by platform access state.' +
        ' WARNING: This returns users in arbitrary order — it does NOT sort by creation date.' +
        ' For "newest" / "most recent" / "latest" users, use `queryActivityLogs` instead with verb="create" and resourceType="users".',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20).describe('Max results to return'),
        platformAccess: z
          .string()
          .optional()
          .describe(
            'Filter by platform access state (e.g. "Approved", "Pending", "Suspended", "Rejected")'
          ),
      }),
      execute: async ({ limit, platformAccess }: { limit: number; platformAccess?: string }) => {
        const params = new URLSearchParams({ limit: String(limit) });
        if (platformAccess) {
          params.set('fieldSelector', `status.platformAccess=${platformAccess}`);
        }
        const result = await datumGet(
          `/apis/iam.miloapis.com/v1alpha1/users?${params}`,
          accessToken
        );
        if (result.error) return result;
        const items = result?.items ?? [];
        return {
          users: Array.isArray(items)
            ? items.map((u: any) => ({
                name: u.metadata?.name,
                email: u.spec?.email,
                givenName: u.spec?.givenName,
                familyName: u.spec?.familyName,
                createdAt: u.metadata?.creationTimestamp,
                platformAccess: u.status?.platformAccess,
                url: `/customers/users/${encodeURIComponent(u.metadata?.name)}`,
              }))
            : [],
        };
      },
    }),

    getUser: tool({
      description:
        'Get detailed information about a single user including profile, approval status, and deactivation state.' +
        ' Use the user resource name (not email) as the userId.',
      inputSchema: z.object({
        userId: z.string().describe('The user resource name (e.g. "users/abc123")'),
      }),
      execute: async ({ userId }: { userId: string }) => {
        const name = userId.startsWith('users/') ? userId.slice('users/'.length) : userId;
        const user = await datumGet(`/apis/iam.miloapis.com/v1alpha1/users/${name}`, accessToken);
        if (user.error) return user;
        return {
          ...user,
          url: `/customers/users/${encodeURIComponent(user.metadata?.name ?? name)}`,
        };
      },
    }),

    getOrganization: tool({
      description:
        'Get detailed information about a single organization.' +
        ' Use the organization resource name.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
      }),
      execute: async ({ orgName }: { orgName: string }) => {
        const name = orgName.startsWith('organizations/')
          ? orgName.slice('organizations/'.length)
          : orgName;
        const org = await datumGet(
          `/apis/resourcemanager.miloapis.com/v1alpha1/organizations/${name}`,
          accessToken
        );
        if (org.error) return org;
        return {
          ...org,
          url: `/customers/organizations/${encodeURIComponent(org.metadata?.name ?? name)}`,
        };
      },
    }),

    getProject: tool({
      description:
        'Get detailed information about a single project.' + ' Use the project resource name.',
      inputSchema: z.object({
        projectName: z.string().describe('The project resource name'),
      }),
      execute: async ({ projectName }: { projectName: string }) => {
        const name = projectName.startsWith('projects/')
          ? projectName.slice('projects/'.length)
          : projectName;
        const project = await datumGet(
          `/apis/resourcemanager.miloapis.com/v1alpha1/projects/${name}`,
          accessToken
        );
        if (project.error) return project;
        return {
          ...project,
          url: `/customers/projects/${encodeURIComponent(project.metadata?.name ?? name)}`,
        };
      },
    }),

    listOrgProjects: tool({
      description: 'List all projects belonging to an organization.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
      }),
      execute: async ({ orgName }: { orgName: string }) => {
        const name = orgName.startsWith('organizations/')
          ? orgName.slice('organizations/'.length)
          : orgName;
        const result = await datumGet(
          `/apis/resourcemanager.miloapis.com/v1alpha1/organizations/${name}/control-plane/apis/resourcemanager.miloapis.com/v1alpha1/projects`,
          accessToken
        );
        if (result.error) return result;
        const items = result?.items ?? [];
        return {
          projects: Array.isArray(items)
            ? items.map((p: any) => ({
                name: p.metadata?.name,
                displayName: p.spec?.displayName,
                url: `/customers/projects/${encodeURIComponent(p.metadata?.name)}`,
              }))
            : [],
        };
      },
    }),

    listOrgMembers: tool({
      description:
        'List the members of an organization: each user with their email, name and roles.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
      }),
      execute: async ({ orgName }: { orgName: string }) =>
        listOrganizationMembers(orgName, accessToken),
    }),

    listUserOrganizations: tool({
      description:
        'List all organizations a user belongs to.' +
        ' Use this after finding a user to see their org memberships.',
      inputSchema: z.object({
        userId: z.string().describe('The user resource name (e.g. "327254604829956109")'),
      }),
      execute: async ({ userId }: { userId: string }) => {
        const name = userId.startsWith('users/') ? userId.slice('users/'.length) : userId;
        const result = await datumGet(
          `/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships?fieldSelector=${encodeURIComponent(`spec.userRef.name=${name}`)}`,
          accessToken
        );
        if (result.error) return result;
        const items = result?.items ?? [];
        return {
          memberships: Array.isArray(items)
            ? items.map((m: any) => {
                const orgName = m.spec?.organizationRef?.name ?? '';
                return {
                  orgName,
                  displayName: m.status?.organization?.displayName,
                  orgType: m.status?.organization?.type,
                  roles: m.spec?.roles,
                  url: `/customers/organizations/${encodeURIComponent(orgName)}`,
                };
              })
            : [],
        };
      },
    }),
  };
}
