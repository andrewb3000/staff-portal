import { isPlatformUser } from './contact-user-link';
import { contactRoutes, userRoutes } from '@/utils/config/routes.config';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';

/** Tabs of the contact detail page, by their path segment ('' is Overview). */
export type ContactTab = 'overview' | 'notes' | 'groups' | 'emails' | 'activity';

const CONTACT_TAB_SEGMENTS: Readonly<Record<string, ContactTab>> = {
  '': 'overview',
  notes: 'notes',
  groups: 'groups',
  emails: 'emails',
  activity: 'activity',
};

/** Where each contact tab lands on the user page. The Activity feed lives in the user's timeline. */
const USER_TAB_FOR_CONTACT_TAB: Readonly<Record<ContactTab, (userId: string) => string>> = {
  overview: userRoutes.overview,
  notes: userRoutes.notes,
  groups: userRoutes.contactGroups,
  emails: userRoutes.emailActivity,
  activity: userRoutes.overview,
};

/**
 * The contact tab a pathname under `contactRoutes.detail(namespace, contactName)`
 * points at. Anything below the detail URL that isn't a known tab reads as
 * Overview. Pure.
 */
export function contactTabFromPath(
  pathname: string,
  namespace: string,
  contactName: string
): ContactTab {
  const base = contactRoutes.detail(namespace, contactName);
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : '';
  // A client-side navigation's data request may still carry React Router's `.data` suffix.
  const segment = (rest.split('/').filter(Boolean)[0] ?? '').replace(/\.data$/, '');
  return CONTACT_TAB_SEGMENTS[segment] ?? 'overview';
}

/** The user page tab that replaces a contact tab. Pure. */
export function userTabHref(userId: string, tab: ContactTab): string {
  return USER_TAB_FOR_CONTACT_TAB[tab](userId);
}

/**
 * Where the contact detail route should send the browser instead of rendering:
 * the matching user page tab when the contact's subject is a User, otherwise
 * null (prospects render the contact page). Pure.
 */
export function contactUserRedirect(
  contact: ComMiloapisNotificationV1Alpha1Contact | null | undefined,
  pathname: string
): string | null {
  if (!contact || !isPlatformUser(contact)) return null;
  const userId = contact.spec?.subject?.name ?? '';
  const tab = contactTabFromPath(
    pathname,
    contact.metadata?.namespace ?? '',
    contact.metadata?.name ?? ''
  );
  return userTabHref(userId, tab);
}

/**
 * The page a link to this contact should open: the user page (its default
 * tab) for a platform user, the contact page for a prospect. `fallback` names
 * the contact when only a reference is known. Pure.
 */
export function contactPageHref(
  contact: ComMiloapisNotificationV1Alpha1Contact | null | undefined,
  fallback?: { namespace?: string; name?: string }
): string {
  if (isPlatformUser(contact)) {
    return userRoutes.detail(contact?.spec?.subject?.name ?? '');
  }
  return contactRoutes.detail(
    contact?.metadata?.namespace ?? fallback?.namespace ?? '',
    contact?.metadata?.name ?? fallback?.name ?? ''
  );
}
