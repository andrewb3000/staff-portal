import { getContactDetailMetadata, useContactDetailData } from '../shared';
import type { Route } from './+types/notes';
import { ContactNotesTable } from '@/features/contact';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = { breadcrumb: () => <Trans>Notes</Trans> };

export const meta: Route.MetaFunction = ({ matches }) => {
  const { contactName } = getContactDetailMetadata(matches);
  return metaObject(`Notes - ${contactName}`);
};

export default function Page() {
  const detail = useContactDetailData();
  return <ContactNotesTable contact={detail.contact} />;
}
