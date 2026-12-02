import type { Route } from './+types/notes';
import { ContactNotesTable } from '@/features/contact';
import { UserLinkedContactState } from '@/features/user';
import { getUserDetailMetadata, useUserDetailData } from '@/routes/customer/user/shared';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = {
  breadcrumb: () => <Trans>Notes</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { userName } = getUserDetailMetadata(matches);
  return metaObject(`Notes - ${userName}`);
};

/** The user's notes, read and written through their primary linked contact. */
export default function Page() {
  const { primaryContact, contactsError } = useUserDetailData();

  return primaryContact ? (
    <ContactNotesTable contact={primaryContact} />
  ) : (
    <UserLinkedContactState contactsError={contactsError} />
  );
}
