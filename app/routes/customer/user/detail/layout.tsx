import type { Route } from './+types/layout';
import { USER_DEFAULT_TAB, type UserDefaultTab } from './default-tab';
import { UserAvatar } from '@/components/user-avatar';
import { DetailShell, type EntityNav, type NavSubItem } from '@/features/milo';
import { authenticator } from '@/modules/auth';
import {
  userWithLinkedContactsQuery,
  type UserWithLinkedContacts,
} from '@/resources/request/server';
import { ENTITY_ICONS, TAB_ICONS } from '@/utils/config/icons.config';
import { userRoutes } from '@/utils/config/routes.config';
import { revalidateOnParamChange } from '@/utils/helpers';
import { useLoaderData } from 'react-router';

const fullNameOf = (data: UserWithLinkedContacts): string =>
  `${data.user.spec?.givenName ?? ''} ${data.user.spec?.familyName ?? ''}`.trim();

/**
 * The default tab also owns the bare user URL, which the index route renders it
 * at. Its own path stays longer, so the other tabs still win on theirs.
 */
const withDefaultMatch = (userId: string, tab: UserDefaultTab, item: NavSubItem): NavSubItem =>
  tab === USER_DEFAULT_TAB && item.href
    ? { ...item, match: [item.href, userRoutes.detail(userId)] }
    : item;

export const handle = {
  breadcrumb: (data: UserWithLinkedContacts) => (
    <span>
      {data.user.spec?.givenName ?? ''} {data.user.spec?.familyName ?? ''}
    </span>
  ),
  // `handle` is module scope (no hooks, no `useLingui` macro — see
  // entity-scoped-left-nav.md's i18n gap, tracked as a follow-up), so these
  // labels are plain strings, same as `NAV_SECTIONS`.
  entityNav: (data: UserWithLinkedContacts, params: { userId?: string }): EntityNav => {
    const userId = params.userId ?? data.user.metadata?.name ?? '';

    return {
      backTo: { label: 'Users', href: userRoutes.list() },
      title: fullNameOf(data) || userId,
      icon: ENTITY_ICONS.user,
      groups: [
        {
          items: [
            withDefaultMatch(userId, 'overview', {
              label: 'Overview',
              href: userRoutes.overview(userId),
              icon: TAB_ICONS.overview,
            }),
            withDefaultMatch(userId, 'account-risk', {
              label: 'Account & Risk',
              href: userRoutes.accountRisk(userId),
              icon: ENTITY_ICONS.fraud,
            }),
            {
              label: 'Organizations',
              href: userRoutes.organization(userId),
              icon: ENTITY_ICONS.organization,
            },
            { label: 'Notes', href: userRoutes.notes(userId), icon: ENTITY_ICONS.note },
            {
              label: 'Contact Groups',
              href: userRoutes.contactGroups(userId),
              icon: ENTITY_ICONS.contactGroup,
            },
            {
              label: 'Email Activity',
              href: userRoutes.emailActivity(userId),
              icon: ENTITY_ICONS.emailActivity,
            },
            {
              label: 'Audit Logs',
              href: userRoutes.auditLogs(userId),
              icon: ENTITY_ICONS.activity,
            },
          ],
        },
      ],
    };
  },
};

export const loader = async ({
  params,
  request,
}: Route.LoaderArgs): Promise<UserWithLinkedContacts> => {
  const session = await authenticator.getSession(request);
  return userWithLinkedContactsQuery(session?.accessToken ?? '', params?.userId ?? '');
};

// Tab switches and search-param changes keep the same entity: don't reload it.
export const shouldRevalidate = revalidateOnParamChange(['userId']);

export default function Layout() {
  const data = useLoaderData<typeof loader>();

  const userId = data.user.metadata?.name ?? '';
  const fullName = fullNameOf(data);

  return (
    <DetailShell
      icon={
        <UserAvatar
          name={fullName || userId}
          avatarUrl={data.user.status?.avatarUrl}
          className="size-10"
        />
      }
      name={fullName || userId}
      subtitle={data.user.spec?.email}
    />
  );
}
