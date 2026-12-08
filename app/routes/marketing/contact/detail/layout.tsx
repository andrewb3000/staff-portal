import type { Route } from './+types/layout';
import {
  ContactTypeBadge,
  ContactUserBanner,
  contactUserRedirect,
  isPlatformUser,
  linkedContactRole,
} from '@/features/contact';
import { DetailShell, type EntityNav } from '@/features/milo';
import { authenticator } from '@/modules/auth';
import {
  contactDetailQuery,
  userDetailQuery,
  userLinkedContactsQuery,
} from '@/resources/request/server';
import { ContactDetailLoaderData } from '@/routes/marketing/contact/shared';
import { ENTITY_ICONS, TAB_ICONS } from '@/utils/config/icons.config';
import { contactRoutes } from '@/utils/config/routes.config';
import { revalidateOnParamChange } from '@/utils/helpers';
import { logger } from '@/utils/logger';
import { Avatar, AvatarFallback } from '@datum-cloud/datum-ui/avatar';
import { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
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

  const token = session?.accessToken ?? '';
  const userId = isPlatformUser(contact) ? (contact?.spec?.subject?.name ?? '') : '';

  // The user's other linked contacts decide which one is primary. A failed list
  // leaves only Milo's own contact for the user known as primary (see linkedContactRole).
  const linkedContacts: ComMiloapisNotificationV1Alpha1Contact[] | null = userId
    ? await userLinkedContactsQuery(token, userId).catch((error: unknown) => {
        logger.warn('Could not list the contacts linked to a user', { userId, error });
        return null;
      })
    : null;

  // The user's primary contact lives on the user page: send each tab to its match
  // there before anything renders. Prospects and the user's other contacts carry
  // on to the contact page, which works on that contact's own notes and groups.
  const userPage = contactUserRedirect(contact, new URL(request.url).pathname, linkedContacts);
  if (userPage) throw redirect(userPage);

  const user: ComMiloapisIamV1Alpha1User | undefined = userId
    ? await userDetailQuery(token, userId)
    : undefined;

  return { contact, user, role: linkedContactRole(contact, linkedContacts) };
};

const userNameOf = (user?: ComMiloapisIamV1Alpha1User): string =>
  [user?.spec?.givenName, user?.spec?.familyName].filter(Boolean).join(' ') ||
  (user?.spec?.email ?? '');

// Tab switches and search-param changes keep the same entity: don't reload it.
export const shouldRevalidate = revalidateOnParamChange(['namespace', 'contactName']);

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
      banner={
        data?.role === 'secondary' ? (
          <ContactUserBanner
            userId={data.contact?.spec?.subject?.name ?? ''}
            userName={userNameOf(data.user)}
          />
        ) : undefined
      }
    />
  );
}
