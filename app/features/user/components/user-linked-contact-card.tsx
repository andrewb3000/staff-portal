import { UserLinkedContactState } from './user-linked-contact-state';
import { DateTime } from '@/components/date';
import { DescriptionList } from '@/components/description-list';
import { SectionCard } from '@/features/milo';
import { useContactGroupMembershipListQuery } from '@/resources/request/client';
import { STATUS_ICONS } from '@/utils/config/icons.config';
import { contactRoutes } from '@/utils/config/routes.config';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Trans } from '@lingui/react/macro';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { Fragment } from 'react';
import { Link } from 'react-router';

type Contact = ComMiloapisNotificationV1Alpha1Contact;

/** `namespace/name`, the contact's full reference. */
const contactRef = (contact: Contact): string =>
  `${contact.metadata?.namespace ?? ''}/${contact.metadata?.name ?? ''}`;

const contactDisplayName = (contact: Contact): string =>
  [contact.spec?.givenName, contact.spec?.familyName].filter(Boolean).join(' ') ||
  (contact.metadata?.name ?? '');

type Props = {
  /** The contact the page reads and writes notes and groups through. */
  primaryContact: Contact | null;
  /** Other contacts linked to the same user, which the page does not use; each links to its own page. */
  extraContacts: Contact[];
  /** True when listing the contacts failed. */
  contactsError: boolean;
  className?: string;
};

/**
 * "Linked contact" card for the user page's side column: the notification
 * contact that notes and contact groups go through, with its group count and
 * created date. Warns when more than one contact is linked to the user, linking
 * to the contact page of each one the page leaves out.
 */
export function UserLinkedContactCard({
  primaryContact,
  extraContacts,
  contactsError,
  className,
}: Props) {
  const groupsQuery = useContactGroupMembershipListQuery(primaryContact?.metadata?.name ?? '');
  const WarningIcon = STATUS_ICONS.warning;

  return (
    <SectionCard title={<Trans>Linked contact</Trans>} className={className}>
      {!primaryContact ? (
        <UserLinkedContactState contactsError={contactsError} size="sm" />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex min-w-0 flex-col">
            <Text size="sm" weight="medium" className="truncate">
              {contactDisplayName(primaryContact)}
            </Text>
            <Text size="xs" textColor="muted" className="truncate">
              {contactRef(primaryContact)}
            </Text>
          </div>
          <DescriptionList
            labelWidth="40%"
            items={[
              {
                label: <Trans>Contact groups</Trans>,
                value: groupsQuery.isLoading ? (
                  <Skeleton className="h-4 w-12" />
                ) : groupsQuery.isError ? (
                  '—'
                ) : (
                  (groupsQuery.data?.items?.length ?? 0)
                ),
              },
              {
                label: <Trans>Created</Trans>,
                value: primaryContact.metadata?.creationTimestamp ? (
                  <DateTime date={primaryContact.metadata.creationTimestamp} />
                ) : (
                  '—'
                ),
              },
            ]}
          />
          {extraContacts.length > 0 && (
            <div className="border-warning/30 bg-warning/10 flex gap-2 rounded-md border p-2">
              <WarningIcon className="text-warning mt-0.5 size-3.5 shrink-0" />
              <Text size="xs">
                <Trans>Also linked to this user:</Trans>{' '}
                {extraContacts.map((contact, index) => (
                  <Fragment key={contactRef(contact)}>
                    {index > 0 && ', '}
                    <Link
                      to={contactRoutes.detail(
                        contact.metadata?.namespace ?? '',
                        contact.metadata?.name ?? ''
                      )}
                      className="underline">
                      {contactRef(contact)}
                    </Link>
                  </Fragment>
                ))}
                .{' '}
                <Trans>
                  Notes and groups on those contacts are not shown here; open a contact to see them.
                </Trans>
              </Text>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
