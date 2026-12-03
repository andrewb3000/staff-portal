import { timeLabel, type TimelineEvent, type TimelineEventType } from '../../lib/contact-timeline';
import { BadgeState } from '@/components/badge';
import { FraudDecisionBadge } from '@/features/fraud';
import { ENTITY_ICONS } from '@/utils/config/icons.config';
import { fraudRoutes } from '@/utils/config/routes.config';
import { startCase } from '@/utils/helpers';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { Trans, useLingui } from '@lingui/react/macro';
import { KeyRound, MousePointerClick, ShieldCheck, UserPlus, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router';

/** Dot icon + colour per event type — mirrors the Pencil design's colour families. */
const DOT: Record<TimelineEventType, { icon: LucideIcon; className: string }> = {
  note: {
    icon: ENTITY_ICONS.note,
    className: 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400',
  },
  email: {
    icon: ENTITY_ICONS.emailActivity,
    className: 'bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400',
  },
  org: {
    icon: ENTITY_ICONS.organization,
    className: 'bg-violet-100 text-violet-600 dark:bg-violet-950 dark:text-violet-400',
  },
  group: { icon: ENTITY_ICONS.contactGroup, className: 'bg-primary/10 text-primary' },
  access: {
    icon: ShieldCheck,
    className: 'bg-green-100 text-green-600 dark:bg-green-950 dark:text-green-400',
  },
  signup: { icon: UserPlus, className: 'bg-muted text-muted-foreground' },
  fraud: {
    icon: ENTITY_ICONS.fraud,
    className: 'bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400',
  },
  action: { icon: MousePointerClick, className: 'bg-muted text-muted-foreground' },
};

/** A recovery email gets a key dot instead of the envelope. */
const RECOVERY_DOT = {
  icon: KeyRound,
  className: 'bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400',
};

/** A failed call gets a red dot. */
const FAILED_DOT_CLASS = 'bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400';

/** The card under a title, shared by the event types that have one. */
function DetailCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-card flex flex-wrap items-center gap-2 rounded-lg border px-3.5 py-2.5">
      {children}
    </div>
  );
}

/** Renders one timeline event: a coloured dot, a title + time head, and an optional detail card. */
export function TimelineItem({ event }: { event: TimelineEvent }) {
  const { t } = useLingui();
  const dot = event.type === 'email' && event.recovery ? RECOVERY_DOT : DOT[event.type];
  const Icon = dot.icon;
  const dotClass = event.type === 'action' && event.failed ? FAILED_DOT_CLASS : dot.className;

  let title: React.ReactNode = null;
  let body: React.ReactNode = null;

  switch (event.type) {
    case 'note':
      title = <Trans>Note by {event.creator || t`someone`}</Trans>;
      body = (
        <div className="bg-card rounded-lg border px-3.5 py-3">
          <Text size="sm" className="break-words whitespace-pre-wrap">
            {event.content}
          </Text>
        </div>
      );
      break;
    case 'email': {
      const subject = event.subject || t`Email`;
      const recovery = event.recovery;
      title = !recovery ? (
        <Trans>Email sent · “{subject}”</Trans>
      ) : recovery.requestedBy === 'support' ? (
        <Trans>Passkey recovery link sent by support</Trans>
      ) : recovery.requestedBy === 'self' ? (
        <Trans>Passkey recovery link requested by the user</Trans>
      ) : (
        <Trans>Passkey recovery link sent</Trans>
      );
      body = (
        <div className="bg-card flex flex-col gap-1 rounded-lg border px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Text size="sm" textColor="muted" className="min-w-0 flex-1 truncate">
              {event.template ? `${event.template} · ${event.to}` : event.to}
            </Text>
            {event.delivered ? (
              <BadgeState state="success" message={t`Delivered`} className="shrink-0" />
            ) : null}
          </div>
          {recovery?.requester ? (
            <Text size="sm">
              <Trans>Sent by {recovery.requester}</Trans>
            </Text>
          ) : null}
          {recovery?.reason ? (
            <Text size="sm" className="break-words whitespace-pre-wrap">
              <Trans>Reason: {recovery.reason}</Trans>
            </Text>
          ) : null}
        </div>
      );
      break;
    }
    case 'org':
      title = event.role ? (
        <Trans>
          Joined {event.org} as {event.role}
        </Trans>
      ) : (
        <Trans>Joined {event.org}</Trans>
      );
      break;
    case 'group':
      title = <Trans>Added to contact group “{event.group}”</Trans>;
      break;
    case 'access': {
      const state = startCase(event.state);
      const previous = event.previous ? startCase(event.previous) : '';
      title = event.current ? (
        <Trans>Platform access is {state}</Trans>
      ) : previous ? (
        <Trans>
          Platform access changed from {previous} to {state}
        </Trans>
      ) : (
        <Trans>Platform access set to {state}</Trans>
      );
      const actor = event.actor ?? '';
      const by =
        event.actorKind === 'system' ? (
          <Trans>By the system ({actor})</Trans>
        ) : event.actorKind === 'staff' ? (
          <Trans>By staff ({actor})</Trans>
        ) : actor ? (
          <Trans>By {actor}</Trans>
        ) : null;
      body =
        by || event.reason || event.current ? (
          <div className="bg-card flex flex-col gap-1 rounded-lg border px-3.5 py-2.5">
            {by ? (
              <Text size="sm" textColor="muted">
                {by}
              </Text>
            ) : null}
            {event.reason ? (
              <Text size="sm" className="break-words whitespace-pre-wrap">
                <Trans>Reason: {event.reason}</Trans>
              </Text>
            ) : null}
            {event.current ? (
              <Text size="xs" textColor="muted">
                {event.historyError ? (
                  <Trans>
                    Couldn&apos;t load access history, so this shows the current state and when it
                    was last set.
                  </Trans>
                ) : (
                  <Trans>
                    No recorded changes were found in the audit log, so this shows the current state
                    and when it was last set.
                  </Trans>
                )}
              </Text>
            ) : null}
          </div>
        ) : null;
      break;
    }
    case 'fraud': {
      const score = event.score ?? '—';
      title = <Trans>Fraud check · score {score}</Trans>;
      body = (
        <DetailCard>
          <FraudDecisionBadge decision={event.decision} />
          {event.trigger ? (
            <Text size="sm" textColor="muted" className="min-w-0 flex-1 truncate">
              <Trans>Trigger: {event.trigger}</Trans>
            </Text>
          ) : (
            <div className="flex-1" />
          )}
          {event.evaluation ? (
            <Link
              to={fraudRoutes.evaluations.detail(event.evaluation)}
              className="text-muted-foreground hover:text-foreground shrink-0 text-sm">
              <Trans>View evaluation</Trans>
            </Link>
          ) : null}
        </DetailCard>
      );
      break;
    }
    case 'action': {
      const verb = startCase(event.verb);
      const target = event.name ? `${event.resource}/${event.name}` : event.resource;
      title = event.failed ? (
        <Trans>
          Failed: {verb} {target}
        </Trans>
      ) : (
        <Trans>
          {verb} {target}
        </Trans>
      );
      const where = event.scope
        ? `${startCase(event.scope.type)} ${event.scope.name}`
        : event.namespace;
      body = (
        <DetailCard>
          <Text size="sm" textColor="muted" className="min-w-0 flex-1 truncate">
            {where ?? t`Account`}
          </Text>
          {event.code !== undefined ? (
            <BadgeState
              state={event.failed ? 'error' : 'success'}
              message={event.failed ? t`Failed (${event.code})` : t`OK (${event.code})`}
              className="shrink-0"
            />
          ) : null}
        </DetailCard>
      );
      break;
    }
    case 'signup':
      title = event.linked ? (
        <Trans>Signed up · contact created</Trans>
      ) : (
        <Trans>Contact created</Trans>
      );
      break;
  }

  return (
    <div className={cn('flex gap-3 py-2', body ? 'items-start' : 'items-center')}>
      <div
        className={cn('flex size-7.5 shrink-0 items-center justify-center rounded-full', dotClass)}>
        <Icon className="size-3.5" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline gap-2">
          <Text size="sm" weight="medium" className="min-w-0 flex-1 truncate">
            {title}
          </Text>
          <Text size="xs" textColor="muted" className="shrink-0">
            {timeLabel(event.timestamp)}
          </Text>
        </div>
        {body}
      </div>
    </div>
  );
}
