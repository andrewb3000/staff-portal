import type { Route } from './+types/contact-groups';
import { ContactGroupsTable } from '@/features/contact';
import { UserLinkedContactState } from '@/features/user';
import { getUserDetailMetadata, useUserDetailData } from '@/routes/customer/user/shared';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = {
  breadcrumb: () => <Trans>Contact Groups</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { userName } = getUserDetailMetadata(matches);
  return metaObject(`Contact Groups - ${userName}`);
};

/** The user's contact groups, read and changed through their primary linked contact. */
export default function Page() {
  const { primaryContact, contactsError } = useUserDetailData();

  return primaryContact ? (
    <ContactGroupsTable contact={primaryContact} />
  ) : (
    <UserLinkedContactState contactsError={contactsError} />
  );
}
