import type { Route } from './+types/layout';
import { ContactTypeBadge, contactUserRedirect, isPlatformUser } from '@/features/contact';
import { DetailShell, type EntityNav } from '@/features/milo';
import { authenticator } from '@/modules/auth';
import { contactDetailQuery, userDetailQuery } from '@/resources/request/server';
import { ContactDetailLoaderData } from '@/routes/marketing/contact/shared';
import { ENTITY_ICONS, TAB_ICONS } from '@/utils/config/icons.config';
import { contactRoutes } from '@/utils/config/routes.config';
import { Avatar, AvatarFallback } from '@datum-cloud/datum-ui/avatar';
import { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import { redirect, useLoaderData } from 'react-router';

export const handle = {
  breadcrumb: (data: ContactDetailLoaderData) => {
    const displayName = [data.contact?.spec?.givenName, data.contact?.spec?.familyName]
      .filter(Boolean)
      .join(' ');
    const contactName = data.contact?.metadata?.name ?? '';

    return <span>{displayName || contactName}</span>;
  },
  // `handle` is module scope (no hooks, no `useLingui` macro — see
  // entity-scoped-left-nav.md's i18n gap, tracked as a follow-up), so these
  // labels are plain strings, same as `NAV_SECTIONS`.
  entityNav: (
    data: ContactDetailLoaderData,
    params: { namespace?: string; contactName?: string }
  ): EntityNav => {
    const namespace = params.namespace ?? data?.contact?.metadata?.namespace ?? '';
    const contactName = params.contactName ?? data?.contact?.metadata?.name ?? '';
    const displayName =
      [data?.contact?.spec?.givenName, data?.contact?.spec?.familyName].filter(Boolean).join(' ') ||
      contactName;
    // The activity feed comes from the linked user's control plane, so a prospect
    // (no linked user) has nothing to show — hide the entry, as the overview does
    // for the Platform account and Organizations cards.
    const linked = isPlatformUser(data?.contact);

    return {
      backTo: { label: 'Contacts', href: contactRoutes.list() },
      title: displayName,
      icon: ENTITY_ICONS.contact,
      groups: [
        {
          items: [
            {
              label: 'Overview',
              href: contactRoutes.detail(namespace, contactName),
              icon: TAB_ICONS.overview,
            },
            {
              label: 'Notes',
              href: contactRoutes.notes(namespace, contactName),
              icon: ENTITY_ICONS.note,
            },
            {
              label: 'Contact Groups',
              href: contactRoutes.group(namespace, contactName),
              icon: ENTITY_ICONS.contactGroup,
            },
            {
              label: 'Email Activity',
              href: contactRoutes.emailsSent(namespace, contactName),
              icon: ENTITY_ICONS.emailActivity,
            },
            ...(linked
              ? [
                  {
                    label: 'Activity',
                    href: contactRoutes.activity(namespace, contactName),
                    icon: ENTITY_ICONS.activity,
                  },
                ]
              : []),
          ],
        },
      ],
    };
  },
};

export const loader = async ({ params, request }: Route.LoaderArgs) => {
  const session = await authenticator.getSession(request);
  const contact = await contactDetailQuery(
    session?.accessToken ?? '',
    params?.contactName ?? '',
    params?.namespace ?? ''
  );

  // A platform user's contact lives on the user page now: send each tab to its
  // match there before anything renders. Prospects carry on to the contact page.
  const userPage = contactUserRedirect(contact, new URL(request.url).pathname);
  if (userPage) throw redirect(userPage);

  let user: ComMiloapisIamV1Alpha1User | undefined;
  if (contact?.spec?.subject?.name && contact?.spec?.subject?.kind === 'User') {
    user = await userDetailQuery(session?.accessToken ?? '', contact?.spec?.subject?.name ?? '');
  }

  return { contact, user };
};

export default function Layout() {
  const data = useLoaderData<typeof loader>();

  const contactName = data?.contact?.metadata?.name ?? '';
  const displayName =
    [data?.contact?.spec?.givenName, data?.contact?.spec?.familyName].filter(Boolean).join(' ') ||
    contactName;
  const initials =
    displayName
      .split(' ')
      .map((n) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase() || '?';

  return (
    <DetailShell
      icon={
        <Avatar className="size-10 rounded-xl">
          <AvatarFallback className="rounded-xl">{initials}</AvatarFallback>
        </Avatar>
      }
      name={
        <span className="flex items-center gap-2">
          {displayName}
          <ContactTypeBadge contact={data?.contact} />
        </span>
      }
      subtitle={data?.contact?.spec?.email}
    />
  );
}
