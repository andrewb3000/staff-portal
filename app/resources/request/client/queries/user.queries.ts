import { auditEventPageQuery, type AuditEventPage } from '../apis/activity.api';
import { userOrgListQuery } from '../apis/membership.api';
// The users list is served by the GraphQL gateway (joins each user's fraud
// decision), mirroring how organizations/projects lists are loaded.
import {
  listAllUsers,
  platformAccessFindQuery,
  userEmailListQuery,
  userGetQuery,
  userListQuery,
} from '../apis/user.api';
import { getUserControlPlanePath } from '@/features/activity/lib/activity-client';
import {
  accessChangesFilter,
  auditWindow,
  auditWindowCount,
  USER_ACTIONS_FILTER,
} from '@/features/contact/lib/timeline-sources';
import { ListQueryParams } from '@/resources/schemas';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

export const userQueryKeys = {
  all: ['users'] as const,
  list: (params?: ListQueryParams) => ['users', 'list', params] as const,
  listAll: ['users', 'list-all'] as const,
  detail: (userId: string) => ['users', 'detail', userId] as const,
  platformAccess: (userId: string) => ['users', 'platform-access', userId] as const,
  organizations: {
    all: (userId: string) => ['users', userId, 'organizations'] as const,
    list: (userId: string) => ['users', userId, 'organizations', 'list'] as const,
  },
  emails: (userId: string, email: string) => ['users', userId, 'emails', email] as const,
  actions: (userId: string) => ['users', userId, 'actions'] as const,
  accessChanges: (platformAccessName: string, windows: number) =>
    ['users', 'access-changes', platformAccessName, windows] as const,
};

/** Where the next page of a windowed audit query starts. */
interface AuditPageParam {
  window: number;
  cursor?: string;
}

/**
 * The user's own write calls, newest first, one 30-day window per page (the
 * activity API's limit), continuing within a window when it was cut short.
 * Pages stop at `maxWindows`. Off until `enabled`, since it queries the audit log.
 */
export const useUserActionsQuery = (
  userId: string,
  options: { enabled?: boolean; maxWindows?: number } = {}
) => {
  const maxWindows = options.maxWindows ?? 12;
  return useInfiniteQuery({
    queryKey: userQueryKeys.actions(userId),
    initialPageParam: { window: 0 } as AuditPageParam,
    queryFn: async ({ pageParam }): Promise<AuditEventPage & AuditPageParam> => ({
      ...(await auditEventPageQuery({
        controlPlanePath: getUserControlPlanePath(userId),
        ...auditWindow(pageParam.window),
        filter: USER_ACTIONS_FILTER,
        limit: 200,
        cursor: pageParam.cursor,
      })),
      window: pageParam.window,
    }),
    getNextPageParam: (last): AuditPageParam | undefined =>
      last.continue
        ? { window: last.window, cursor: last.continue }
        : last.window + 1 < maxWindows
          ? { window: last.window + 1 }
          : undefined,
    enabled: (options.enabled ?? true) && !!userId,
    staleTime: 5 * 60 * 1000,
  });
};

/**
 * Successful writes to a user's PlatformAccess, from a platform-wide audit query
 * over every 30-day window back to `since` (signup), at most `maxWindows`.
 */
export const useUserAccessChangesQuery = (
  platformAccessName: string,
  since: string | undefined,
  options: { maxWindows?: number } = {}
) => {
  const windows = auditWindowCount(new Date(), since, options.maxWindows ?? 6);
  return useQuery({
    queryKey: userQueryKeys.accessChanges(platformAccessName, windows),
    queryFn: async () => {
      const pages = await Promise.all(
        Array.from({ length: windows }, (_, index) =>
          auditEventPageQuery({
            ...auditWindow(index),
            filter: accessChangesFilter(platformAccessName),
            limit: 100,
          })
        )
      );
      return pages.flatMap((page) => page.events);
    },
    enabled: !!platformAccessName,
    staleTime: 5 * 60 * 1000,
  });
};

export const useUserDetailQuery = (userId: string) => {
  return useQuery({
    queryKey: userQueryKeys.detail(userId),
    queryFn: () => userGetQuery(userId),
    enabled: !!userId,
  });
};

/**
 * The user's PlatformAccess resource — the source of truth for their access state
 * (Pending/Approved/Rejected/Suspended). Returns null if none exists yet.
 */
export const usePlatformAccessQuery = (userId: string) => {
  return useQuery({
    queryKey: userQueryKeys.platformAccess(userId),
    queryFn: () => platformAccessFindQuery(userId),
    enabled: !!userId,
  });
};

export const useUserListQuery = (params?: ListQueryParams) => {
  return useQuery({
    queryKey: userQueryKeys.list(params),
    queryFn: () => userListQuery(params),
    staleTime: 5 * 60 * 1000,
  });
};

/** Full user list (walks the `continue` cursor) — for views needing a true total. */
export const useAllUsersQuery = () => {
  return useQuery({
    queryKey: userQueryKeys.listAll,
    queryFn: () => listAllUsers(),
    staleTime: 5 * 60 * 1000,
  });
};

export const useUserOrganizationListQuery = (userId: string) => {
  return useQuery({
    queryKey: userQueryKeys.organizations.list(userId),
    queryFn: () => userOrgListQuery(userId),
    enabled: !!userId,
  });
};

/**
 * Emails sent to a user — unions matches by the user's email address and by
 * userRef. Pass the contact's email so it also works before a user is linked.
 */
export const useUserEmailListQuery = (
  userId: string,
  email: string,
  options: { enabled?: boolean } = {}
) => {
  return useQuery({
    queryKey: userQueryKeys.emails(userId, email),
    queryFn: () => userEmailListQuery(userId, email),
    enabled: options.enabled ?? (!!userId || !!email),
    staleTime: 5 * 60 * 1000,
  });
};

export const useInvalidateUserList = () => {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: userQueryKeys.all });
  };
};
