import type { Route } from './+types/overview';
import { DateTime } from '@/components/date';
import { DescriptionList } from '@/components/description-list';
import {
  ContactAboutCard,
  ContactEmailsCard,
  ContactGroupsCard,
  ContactOrganizationsCard,
  ContactOverviewSummary,
  ContactTimeline,
} from '@/features/contact';
import { SectionCard } from '@/features/milo';
import { UserLinkedContactCard, UserLinkedContactState, UserSessionsCard } from '@/features/user';
import { getUserDetailMetadata, useUserDetailData } from '@/routes/customer/user/shared';
import { userRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';
import type { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';

export const handle = {
  breadcrumb: () => <Trans>Overview</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { userName } = getUserDetailMetadata(matches);
  return metaObject(`Overview - ${userName}`);
};

/**
 * "About" from the user's own fields, for when there is no linked contact to
 * show (and edit) instead. Read-only: editing would create a contact.
 */
function UserAboutCard({ user }: { user: ComMiloapisIamV1Alpha1User }) {
  return (
    <SectionCard title={<Trans>About</Trans>}>
      <DescriptionList
        labelWidth="40%"
        items={[
          { label: <Trans>First name</Trans>, value: user.spec?.givenName || '—' },
          { label: <Trans>Last name</Trans>, value: user.spec?.familyName || '—' },
          { label: <Trans>Email</Trans>, value: user.spec?.email || '—' },
          {
            label: <Trans>Created</Trans>,
            value: user.metadata?.creationTimestamp ? (
              <DateTime date={user.metadata.creationTimestamp} />
            ) : (
              '—'
            ),
          },
          { label: <Trans>Resource</Trans>, value: user.metadata?.name || '—' },
        ]}
      />
    </SectionCard>
  );
}

/**
 * The person page's overview, laid out like the contact page's: summary strip,
 * note composer and timeline in the main column, context cards on the side.
 * Notes and contact groups go through the user's primary linked contact; with
 * none, the composer is hidden and the groups card says so.
 */
export default function Page() {
  const { user, primaryContact, extraContacts, contactsError } = useUserDetailData();
  const userId = user.metadata?.name ?? '';
  const contact = primaryContact ?? undefined;
  const contactName = contact?.metadata?.name ?? '';
  const email = contact?.spec?.email || user.spec?.email || '';

  return (
    <div className="m-4 flex flex-col gap-4">
      <ContactOverviewSummary
        contactName={contactName}
        email={email}
        userId={userId}
        linked
        user={user}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {contactsError && (
            <SectionCard>
              <UserLinkedContactState contactsError size="sm" />
            </SectionCard>
          )}
          <ContactTimeline contact={contact} user={user} linked />
        </div>

        <div className="flex flex-col gap-4">
          {contact ? (
            <ContactAboutCard contact={contact} user={user} />
          ) : (
            <UserAboutCard user={user} />
          )}
          <UserSessionsCard userId={userId} viewAllHref={userRoutes.accountRisk(userId)} />
          <ContactOrganizationsCard userId={userId} />
          {contactsError ? (
            <SectionCard title={<Trans>Contact groups</Trans>}>
              <UserLinkedContactState contactsError size="sm" />
            </SectionCard>
          ) : (
            <ContactGroupsCard
              contactName={contactName}
              contactNamespace={contact?.metadata?.namespace}
            />
          )}
          <ContactEmailsCard
            userId={userId}
            email={email}
            viewAllHref={userRoutes.emailActivity(userId)}
          />
          <UserLinkedContactCard
            primaryContact={primaryContact}
            extraContacts={extraContacts}
            contactsError={contactsError}
          />
        </div>
      </div>
    </div>
  );
}
