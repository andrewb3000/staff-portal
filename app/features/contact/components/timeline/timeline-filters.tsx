import { type TimelineEventType } from '../../lib/contact-timeline';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { Trans } from '@lingui/react/macro';
import * as React from 'react';

/** Which event types each filter chip reveals (`null` = all). Shared with the feed's filter logic. */
export const TIMELINE_FILTERS: {
  key: string;
  label: React.ReactNode;
  types: TimelineEventType[] | null;
}[] = [
  { key: 'all', label: <Trans>All</Trans>, types: null },
  { key: 'notes', label: <Trans>Notes</Trans>, types: ['note'] },
  { key: 'emails', label: <Trans>Emails</Trans>, types: ['email'] },
  { key: 'orgs', label: <Trans>Organizations</Trans>, types: ['org'] },
  { key: 'groups', label: <Trans>Contact groups</Trans>, types: ['group'] },
  { key: 'account', label: <Trans>Account</Trans>, types: ['access', 'signup', 'fraud'] },
];

/** Event types shown only while the Actions toggle is on, whatever chip is active. */
export const ACTION_EVENT_TYPES: TimelineEventType[] = ['action'];

type Props = {
  active: string;
  onChange: (key: string) => void;
  /** The Actions toggle; omitted where there is no user whose actions to show. */
  showActions?: boolean;
  onToggleActions?: () => void;
  sortDir: 'desc' | 'asc';
  onToggleSort: () => void;
};

function Chip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex items-center rounded-full px-2.5 py-0.5 transition-colors',
        pressed ? 'bg-foreground' : 'bg-card hover:bg-accent border'
      )}>
      <Text
        size="xs"
        className={cn(
          'leading-normal font-medium',
          pressed ? 'text-background' : 'text-muted-foreground'
        )}>
        {children}
      </Text>
    </button>
  );
}

export function TimelineFilters({
  active,
  onChange,
  showActions,
  onToggleActions,
  sortDir,
  onToggleSort,
}: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {TIMELINE_FILTERS.map((f) => (
        <Chip key={f.key} pressed={f.key === active} onClick={() => onChange(f.key)}>
          {f.label}
        </Chip>
      ))}
      {onToggleActions ? (
        <>
          <div className="bg-border h-4 w-px" aria-hidden />
          {/* A toggle, not a view: it adds the user's own calls to whatever is shown. */}
          <Chip pressed={!!showActions} onClick={onToggleActions}>
            <Trans>Actions</Trans>
          </Chip>
        </>
      ) : null}
      <div className="flex-1" />
      <button
        type="button"
        onClick={onToggleSort}
        className="hover:text-foreground text-muted-foreground transition-colors">
        <Text size="xs" className="text-inherit">
          {sortDir === 'desc' ? <Trans>Newest first ↓</Trans> : <Trans>Oldest first ↑</Trans>}
        </Text>
      </button>
    </div>
  );
}
