import { AddToGroupDialog } from './add-to-group-dialog';
import { BadgeState } from '@/components/badge';
import { DialogConfirm } from '@/components/dialog';
import { EmptyState } from '@/components/empty-state';
import { UserAvatar } from '@/components/user-avatar';
import { SectionCard } from '@/features/milo';
import {
  contactQueryKeys,
  useContactGroupMembershipListQuery,
  useDeleteContactGroupMembershipMutation,
} from '@/resources/request/client';
import type { ContactMembershipWithContactGroup } from '@/resources/schemas';
import { ACTION_ICONS, ENTITY_ICONS } from '@/utils/config/icons.config';
import { contactGroupRoutes } from '@/utils/config/routes.config';
import { Button } from '@datum-cloud/datum-ui/button';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Trans, useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { Link2Off } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

type Props = {
  /** The contact's name, or empty when the person has no linked contact. */
  contactName?: string;
  /** The contact's namespace, for adding it to a group. */
  contactNamespace?: string;
  className?: string;
};

/**
 * "Contact groups" card: the groups a contact belongs to, with visibility.
 * Add via the group picker, remove per row with confirmation (#761). The full
 * table stays on the Contact groups tab.
 */
export function ContactGroupsCard({ contactName = '', contactNamespace, className }: Props) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const query = useContactGroupMembershipListQuery(contactName);
  const items = query.data?.items ?? [];

  const [removing, setRemoving] = useState<ContactMembershipWithContactGroup | null>(null);
  const deleteMembership = useDeleteContactGroupMembershipMutation();
  const removingName =
    removing?.contactGroup?.spec?.displayName ?? removing?.contactGroup?.metadata?.name ?? '';

  return (
    <SectionCard
      title={<Trans>Contact groups</Trans>}
      action={
        contactName ? (
          <AddToGroupDialog
            contactName={contactName}
            contactNamespace={contactNamespace}
            variant="card"
          />
        ) : undefined
      }
      className={className}>
      {!contactName ? (
        <EmptyState
          icon={Link2Off}
          title={<Trans>No linked contact</Trans>}
          description={
            <Trans>Contact groups belong to a contact, and none is linked to this user.</Trans>
          }
        />
      ) : query.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={ENTITY_ICONS.contactGroup}
          title={<Trans>No contact groups</Trans>}
          description={<Trans>This contact isn&apos;t in any groups yet.</Trans>}
        />
      ) : (
        <ul className="divide-y">
          {items.map((m) => {
            const groupName = m.contactGroup?.metadata?.name ?? m.spec?.contactGroupRef?.name ?? '';
            const displayName = m.contactGroup?.spec?.displayName;
            const visibility = m.contactGroup?.spec?.visibility;
            return (
              <li
                key={m.metadata?.name ?? groupName}
                className="group flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                <UserAvatar name={displayName || groupName} className="size-8 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <Link to={contactGroupRoutes.detail(groupName)} className="truncate text-sm">
                    {displayName || groupName}
                  </Link>
                  <Text size="xs" textColor="muted" className="truncate">
                    {groupName}
                  </Text>
                </div>
                {visibility ? <BadgeState state={visibility} /> : null}
                <Button
                  type="quaternary"
                  theme="borderless"
                  size="xs"
                  icon={<ACTION_ICONS.delete size={14} />}
                  aria-label={t`Remove from ${displayName || groupName}`}
                  onClick={() => setRemoving(m)}
                />
              </li>
            );
          })}
        </ul>
      )}

      <DialogConfirm
        open={!!removing}
        onOpenChange={() => setRemoving(null)}
        title={t`Remove from Contact Group`}
        description={t`Are you sure you want to remove this contact from "${removingName}"? This action cannot be undone.`}
        confirmText={t`Remove`}
        cancelText={t`Cancel`}
        variant="destructive"
        onConfirm={async () => {
          await deleteMembership.mutateAsync(removing?.metadata);
          await queryClient.invalidateQueries({
            queryKey: contactQueryKeys.groups.all(contactName),
          });
          setRemoving(null);
          toast.success(t`Removed from contact group successfully`);
        }}
      />
    </SectionCard>
  );
}
