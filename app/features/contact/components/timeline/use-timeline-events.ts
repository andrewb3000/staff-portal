import { buildTimelineEvents } from '../../lib/contact-timeline';
import { auditWindowCount } from '../../lib/timeline-sources';
import {
  useContactGroupMembershipListQuery,
  useFraudEvaluationListQuery,
  useNoteCreatorNamesQuery,
  useNotesQuery,
  usePlatformAccessQuery,
  useUserAccessChangesQuery,
  useUserActionsQuery,
  useUserEmailListQuery,
  useUserOrganizationListQuery,
  type NoteSubjectRef,
} from '@/resources/request/client';
import type { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import * as React from 'react';

/** Stable empty default so an unresolved creator-names query doesn't churn the events memo. */
const EMPTY_CREATOR_NAMES: Record<string, string> = {};

/** The user's own actions, loaded only while the timeline shows them. */
export interface TimelineActionsState {
  isLoading: boolean;
  isError: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
  /** How many 30-day windows have been read, newest first. */
  windowsLoaded: number;
  /** How many actions were found in them. */
  count: number;
}

/**
 * Fetches everything the timeline merges (shared query keys with the overview,
 * so React Query dedupes) and derives the pure event list. Also returns the note
 * subject so the composer can write against the same resource.
 */
export function useContactTimelineEvents(
  contact: ComMiloapisNotificationV1Alpha1Contact | undefined,
  user: ComMiloapisIamV1Alpha1User | undefined,
  linked: boolean,
  options: { showActions?: boolean } = {}
) {
  const contactName = contact?.metadata?.name ?? '';
  const namespace = contact?.metadata?.namespace ?? '';
  // The user page may have no linked contact: fall back to the user's own address.
  const email = contact?.spec?.email || user?.spec?.email || '';
  const userId = linked ? (user?.metadata?.name ?? '') : '';

  const noteSubject: NoteSubjectRef = {
    apiGroup: 'notification.miloapis.com',
    kind: 'Contact',
    name: contactName,
    namespace,
  };

  const notesQuery = useNotesQuery(noteSubject);
  const notes = React.useMemo(() => notesQuery.data?.items ?? [], [notesQuery.data]);
  const creatorIds = React.useMemo(
    () => [
      ...new Set(notes.map((n) => n.spec?.creatorRef?.name).filter((id): id is string => !!id)),
    ],
    [notes]
  );
  const { data: creatorNames = EMPTY_CREATOR_NAMES } = useNoteCreatorNamesQuery(creatorIds);

  const { data: emailData, isLoading: emailsLoading } = useUserEmailListQuery(userId, email, {
    enabled: linked && !!email,
  });
  const orgsQuery = useUserOrganizationListQuery(userId);
  const groupsQuery = useContactGroupMembershipListQuery(contactName);
  const { data: platformAccess, isLoading: accessLoading } = usePlatformAccessQuery(userId);
  // User-only sources: every hook below is disabled without a user id.
  const accessChangesQuery = useUserAccessChangesQuery(
    platformAccess?.metadata?.name ?? '',
    user?.metadata?.creationTimestamp
  );
  const fraudQuery = useFraudEvaluationListQuery(userId ? { search: userId } : undefined, {
    enabled: !!userId,
  });
  // Older windows stop at signup: nothing the user did can be older than that.
  const actionsQuery = useUserActionsQuery(userId, {
    enabled: !!options.showActions,
    maxWindows: auditWindowCount(new Date(), user?.metadata?.creationTimestamp, 12),
  });
  const actionEvents = React.useMemo(
    () => (actionsQuery.data?.pages ?? []).flatMap((page) => page.events),
    [actionsQuery.data]
  );

  const isLoading =
    notesQuery.isLoading ||
    orgsQuery.isLoading ||
    groupsQuery.isLoading ||
    emailsLoading ||
    accessLoading ||
    fraudQuery.isLoading;

  const events = React.useMemo(
    () =>
      buildTimelineEvents({
        notes,
        creatorNames,
        emails: emailData?.items,
        orgs: orgsQuery.data?.items,
        groups: groupsQuery.data?.items,
        recipientEmail: email,
        // Hold the current-state fallback back until the audit log has answered,
        // so it doesn't show and then give way to the recorded changes.
        platformAccess: accessChangesQuery.isLoading ? undefined : (platformAccess ?? undefined),
        accessChanges: accessChangesQuery.data,
        accessChangesError: accessChangesQuery.isError,
        fraudEvaluations: fraudQuery.data?.items,
        actions: actionEvents,
        signupTimestamp: user?.metadata?.creationTimestamp ?? contact?.metadata?.creationTimestamp,
        linked,
      }),
    [
      notes,
      creatorNames,
      emailData,
      orgsQuery.data,
      groupsQuery.data,
      platformAccess,
      accessChangesQuery.data,
      accessChangesQuery.isLoading,
      accessChangesQuery.isError,
      fraudQuery.data,
      actionEvents,
      user,
      contact,
      email,
      linked,
    ]
  );

  const pages = actionsQuery.data?.pages ?? [];
  const actions: TimelineActionsState = {
    isLoading: actionsQuery.isLoading,
    isError: actionsQuery.isError,
    hasMore: actionsQuery.hasNextPage,
    isLoadingMore: actionsQuery.isFetchingNextPage,
    loadMore: () => void actionsQuery.fetchNextPage(),
    windowsLoaded: pages.length ? pages[pages.length - 1].window + 1 : 0,
    count: actionEvents.length,
  };

  return { events, isLoading, noteSubject, actions };
}
