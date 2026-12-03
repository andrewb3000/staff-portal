import { DateTime } from '@/components/date';
import { EmptyState } from '@/components/empty-state';
import { SectionCard } from '@/features/milo';
import type { GqlSession } from '@/resources/gql/session.gql';
import { useSessionListEnrichedQuery } from '@/resources/request/client';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Trans, useLingui } from '@lingui/react/macro';
import { GlobeIcon } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';

const MAX_ROWS = 3;

/** Newest first. */
const byNewest = (a: GqlSession, b: GqlSession): number =>
  (b.createdAt ?? '').localeCompare(a.createdAt ?? '');

type Props = {
  userId: string;
  /** Target for "View all", where sessions can be revoked. */
  viewAllHref?: string;
  className?: string;
};

/**
 * Compact, read-only "Sessions" card for the user page's side column: the most
 * recent active sessions. Revoking stays on the Account & Risk tab. Shares the
 * session query with the identities card there.
 */
export function UserSessionsCard({ userId, viewAllHref, className }: Props) {
  const { t } = useLingui();
  const query = useSessionListEnrichedQuery(userId);
  const sessions = useMemo(() => [...(query.data ?? [])].sort(byNewest), [query.data]);

  return (
    <SectionCard
      className={className}
      title={
        sessions.length ? <Trans>Sessions ({sessions.length})</Trans> : <Trans>Sessions</Trans>
      }
      action={
        viewAllHref && sessions.length > 0 ? (
          <Link to={viewAllHref} className="text-muted-foreground hover:text-foreground text-sm">
            <Trans>View all</Trans>
          </Link>
        ) : undefined
      }>
      {query.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      ) : query.isError ? (
        <Text textColor="muted" size="sm">
          <Trans>Failed to load sessions.</Trans>
        </Text>
      ) : sessions.length === 0 ? (
        <EmptyState size="sm" icon={GlobeIcon} title={<Trans>No active sessions</Trans>} />
      ) : (
        <ul className="divide-y">
          {sessions.slice(0, MAX_ROWS).map((session) => {
            const detail = [session.userAgent?.formatted, session.location?.formatted]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={session.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-1 flex-col">
                  <Text size="sm" className="truncate">
                    {session.ipAddress ?? t`Unknown IP`}
                  </Text>
                  {detail ? (
                    <Text size="xs" textColor="muted" className="truncate">
                      {detail}
                    </Text>
                  ) : null}
                </div>
                {session.createdAt ? (
                  <Text size="xs" textColor="muted" className="shrink-0">
                    <DateTime date={session.createdAt} variant="relative" />
                  </Text>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
