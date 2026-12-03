import { ContactSummaryStrip, StatTile } from './contact-summary-strip';
import { DateTime } from '@/components/date';
import { fraudDecisionColor } from '@/features/fraud';
import {
  useContactGroupMembershipListQuery,
  useFraudEvaluationListQuery,
  usePlatformAccessQuery,
  useUserEmailListQuery,
  useUserOrganizationListQuery,
} from '@/resources/request/client';
import { startCase } from '@/utils/helpers';
import { cn } from '@datum-cloud/datum-ui/utils';
import { Trans, useLingui } from '@lingui/react/macro';
import type { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import * as React from 'react';

/** Big-text colour for a platform-access state, mirroring the state badge palette. */
const ACCESS_STATE_COLOR: Record<string, string> = {
  Approved: 'text-green-600 dark:text-green-400',
  Pending: 'text-yellow-600 dark:text-yellow-400',
  Rejected: 'text-red-600 dark:text-red-400',
  Suspended: 'text-amber-600 dark:text-amber-400',
};

/** Counts memberships holding the given role (exact, case-insensitive match on the role name). */
function countRole(
  memberships: { spec?: { roles?: { name?: string }[] } }[],
  role: string
): number {
  return memberships.filter((m) =>
    (m.spec?.roles ?? []).some((r) => (r.name ?? '').toLowerCase() === role)
  ).length;
}

type Props = {
  /** The person's notification contact name, or empty when no contact is linked. */
  contactName?: string;
  /** Email address emails are matched on (the contact's, else the user's). */
  email: string;
  /** The platform user id, or empty for a prospect. */
  userId: string;
  /** Whether the person has a platform account; gates the user-only tiles. */
  linked: boolean;
  /** The platform user, for the signed-up hint. */
  user?: ComMiloapisIamV1Alpha1User;
  className?: string;
};

/**
 * The overview summary strip for a person: platform access, organizations,
 * contact groups, email activity and fraud check. User-only tiles are omitted
 * for a prospect; the contact groups tile is omitted when no contact is linked.
 * Shares query keys with the overview cards and timeline, so counts agree.
 */
export function ContactOverviewSummary({
  contactName = '',
  email,
  userId,
  linked,
  user,
  className,
}: Props) {
  const { t } = useLingui();

  // Contact-scoped (available for prospects too).
  const groupsQuery = useContactGroupMembershipListQuery(contactName);
  const groupCount = groupsQuery.data?.items?.length ?? 0;

  // User-only stats (omitted for a prospect).
  const { data: platformAccess, isLoading: accessLoading } = usePlatformAccessQuery(userId);
  const accessState = platformAccess?.spec?.state;

  const orgsQuery = useUserOrganizationListQuery(userId);
  const orgs = React.useMemo(() => orgsQuery.data?.items ?? [], [orgsQuery.data]);
  const orgCount = orgs.length;
  const ownerCount = countRole(orgs, 'owner');
  const editorCount = countRole(orgs, 'editor');
  const orgHint = [
    ownerCount ? t`Owner of ${ownerCount}` : null,
    editorCount ? t`editor of ${editorCount}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const { data: fraudData, isLoading: fraudLoading } = useFraudEvaluationListQuery(
    userId ? { search: userId } : undefined,
    { enabled: !!userId }
  );
  const latestEval = fraudData?.items?.[0];

  // Emails are contact-scoped: a prospect still has emails sent to its address, so
  // this isn't gated on a linked user. Shared with the Emails sent card and tab.
  const { data: emails, isLoading: emailsLoading } = useUserEmailListQuery(userId, email, {
    enabled: !!email || !!userId,
  });
  const emailCount = emails?.items?.length ?? 0;

  return (
    <ContactSummaryStrip className={className}>
      {linked && (
        <StatTile
          label={<Trans>Platform access</Trans>}
          loading={accessLoading}
          value={
            accessState ? (
              <span className={ACCESS_STATE_COLOR[accessState] ?? ''}>
                {startCase(accessState)}
              </span>
            ) : (
              '—'
            )
          }
          hint={
            user?.metadata?.creationTimestamp ? (
              <span>
                <Trans>Signed up</Trans> <DateTime date={user.metadata.creationTimestamp} />
              </span>
            ) : undefined
          }
        />
      )}
      {linked && (
        <StatTile
          label={<Trans>Organizations</Trans>}
          loading={orgsQuery.isLoading}
          value={orgCount}
          hint={orgHint || undefined}
        />
      )}
      {contactName ? (
        <StatTile
          label={<Trans>Contact groups</Trans>}
          loading={groupsQuery.isLoading}
          value={groupCount}
        />
      ) : null}
      <StatTile label={<Trans>Email Activity</Trans>} loading={emailsLoading} value={emailCount} />
      {linked && (
        <StatTile
          label={<Trans>Fraud check</Trans>}
          loading={fraudLoading}
          value={
            latestEval?.status?.decision ? (
              <span className={cn(fraudDecisionColor(latestEval.status.decision))}>
                {startCase(latestEval.status.decision)}
              </span>
            ) : (
              '—'
            )
          }
          hint={
            latestEval?.status?.lastEvaluationTime ? (
              <span>
                <Trans>Evaluated</Trans> <DateTime date={latestEval.status.lastEvaluationTime} />
              </span>
            ) : undefined
          }
        />
      )}
    </ContactSummaryStrip>
  );
}
