import { getContactDetailMetadata, useContactDetailData } from '../shared';
import type { Route } from './+types/index';
import AppActionBar from '@/components/app-actiobar';
import {
  AddToGroupDialog,
  ContactAboutCard,
  ContactEmailsCard,
  ContactGroupsCard,
  ContactOrganizationsCard,
  ContactOverviewSummary,
  ContactPlatformAccountCard,
  ContactTimeline,
  EditContactDialog,
  isPlatformUser,
} from '@/features/contact';
import { contactRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';

export const meta: Route.MetaFunction = ({ matches }) => {
  const { contactName } = getContactDetailMetadata(matches);
  return metaObject(`Overview - ${contactName}`);
};

export default function Page() {
  const data = useContactDetailData();
  const contact = data?.contact;
  const user = data?.user;
  const contactName = contact?.metadata?.name ?? '';
  const email = contact?.spec?.email ?? '';
  const linked = isPlatformUser(contact);
  const userId = linked ? (user?.metadata?.name ?? '') : '';

  return (
    <div className="m-4 flex flex-col gap-4">
      {/* Header CTAs live on the overview only, injected via AppActionBar so they
          don't persist across the other detail tabs. */}
      <AppActionBar>
        <span className="flex items-center gap-2">
          <AddToGroupDialog
            contactName={contactName}
            contactNamespace={contact?.metadata?.namespace ?? 'default'}
            variant="header"
          />
          <EditContactDialog contact={contact} user={user} variant="header" />
        </span>
      </AppActionBar>

      <ContactOverviewSummary
        contactName={contactName}
        email={email}
        userId={userId}
        linked={linked}
        user={user}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Main column — read-only activity timeline (#759). */}
        <div className="flex flex-col gap-4 lg:col-span-2">
          <ContactTimeline contact={contact} user={user} linked={linked} />
        </div>

        {/* Right rail — context cards (#760 / #761 / #762 / #784). */}
        <div className="flex flex-col gap-4">
          <ContactAboutCard contact={contact} user={user} />
          {linked && <ContactPlatformAccountCard user={user} />}
          {linked && <ContactOrganizationsCard userId={userId} />}
          <ContactGroupsCard
            contactName={contactName}
            contactNamespace={contact?.metadata?.namespace}
          />
          <ContactEmailsCard
            userId={userId}
            email={email}
            viewAllHref={contactRoutes.emailsSent(contact?.metadata?.namespace ?? '', contactName)}
          />
        </div>
      </div>
    </div>
  );
}
