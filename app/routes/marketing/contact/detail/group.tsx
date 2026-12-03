import { getContactDetailMetadata, useContactDetailData } from '../shared';
import type { Route } from './+types/index';
import { ContactGroupsTable } from '@/features/contact';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = { breadcrumb: () => <Trans>Contact Groups</Trans> };

export const meta: Route.MetaFunction = ({ matches }) => {
  const { contactName } = getContactDetailMetadata(matches);
  return metaObject(`Contact Groups - ${contactName}`);
};

export default function Page() {
  const detail = useContactDetailData();
  return <ContactGroupsTable contact={detail.contact} />;
}
