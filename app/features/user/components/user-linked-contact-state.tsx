import { EmptyState } from '@/components/empty-state';
import { STATUS_ICONS } from '@/utils/config/icons.config';
import { Trans } from '@lingui/react/macro';
import { Link2Off } from 'lucide-react';

type Props = {
  /** True when listing the user's contacts failed, so "none linked" is not known. */
  contactsError: boolean;
  /** `sm` inside a card, `md` (default) for a full tab. */
  size?: 'sm' | 'md';
  className?: string;
};

/**
 * What the user page shows where a linked contact is needed and there isn't one:
 * an error when the contacts could not be listed, else "No linked contact". The
 * two must stay apart, since a failed read says nothing about whether one exists.
 */
export function UserLinkedContactState({ contactsError, size = 'md', className }: Props) {
  return contactsError ? (
    <EmptyState
      icon={STATUS_ICONS.error}
      size={size}
      className={className}
      title={<Trans>Could not load the linked contact</Trans>}
      description={
        <Trans>
          Notes and contact groups belong to the user&apos;s contact, and the contacts could not be
          listed. Reload the page to try again.
        </Trans>
      }
    />
  ) : (
    <EmptyState
      icon={Link2Off}
      size={size}
      className={className}
      title={<Trans>No linked contact</Trans>}
      description={
        <Trans>
          Notes and contact groups belong to a contact, and none is linked to this user.
        </Trans>
      }
    />
  );
}
