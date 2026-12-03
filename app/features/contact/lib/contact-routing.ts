import { isPlatformUser, isUserContact, selectLinkedContacts } from './contact-user-link';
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

type Contact = ComMiloapisNotificationV1Alpha1Contact;

/**
 * Where a contact stands relative to the user page: a prospect has no user; the
 * primary is the contact the user page reads and writes through; a secondary is
 * another contact linked to the same user, which keeps its own contact page.
 */
export type LinkedContactRole = 'prospect' | 'primary' | 'secondary';

const sameContact =
  (a: Contact) =>
  (b: Contact): boolean =>
    a.metadata?.namespace === b.metadata?.namespace && a.metadata?.name === b.metadata?.name;

/**
 * The contact's role among the contacts linked to its user. The primary is
 * chosen by {@link selectLinkedContacts}, the same rule the user page uses.
 * `linkedContacts` is null when listing them failed: Milo's own
 * `milo-system/user-<id>` contact is then still known to be the primary, and any
 * other contact counts as secondary, so it stays on its own page. Pure.
 */
export function linkedContactRole(
  contact: Contact | null | undefined,
  linkedContacts: readonly Contact[] | null
): LinkedContactRole {
  if (!contact || !isPlatformUser(contact)) return 'prospect';
  const userId = contact.spec?.subject?.name ?? '';
  if (isUserContact(userId)(contact)) return 'primary';
  if (!linkedContacts) return 'secondary';
  const candidates = linkedContacts.some(sameContact(contact))
    ? linkedContacts
    : [...linkedContacts, contact];
  const { primaryContact } = selectLinkedContacts(userId, candidates);
  return primaryContact && sameContact(contact)(primaryContact) ? 'primary' : 'secondary';
}

/**
 * Where the contact detail route should send the browser instead of rendering:
 * the matching user page tab when the contact is its user's primary contact,
 * otherwise null. Prospects and secondary contacts render the contact page, so
 * their own notes and groups stay reachable. Pure.
 */
export function contactUserRedirect(
  contact: Contact | null | undefined,
  pathname: string,
  linkedContacts: readonly Contact[] | null
): string | null {
  if (!contact || linkedContactRole(contact, linkedContacts) !== 'primary') return null;
  const userId = contact.spec?.subject?.name ?? '';
  const tab = contactTabFromPath(
    pathname,
    contact.metadata?.namespace ?? '',
    contact.metadata?.name ?? ''
  );
  return userTabHref(userId, tab);
}

/**
 * The page a link to this contact should open. Milo's own contact for a user
 * (`milo-system/user-<id>`), which is always the primary, links to the user
 * page. Every other contact links to its own contact page: a link knows only
 * this contact, not the user's others, so the contact page's loader decides,
 * and sends a primary on to the user page. `fallback` names the contact when
 * only a reference is known. Pure.
 */
export function contactPageHref(
  contact: Contact | null | undefined,
  fallback?: { namespace?: string; name?: string }
): string {
  const userId = contact?.spec?.subject?.name ?? '';
  if (contact && isPlatformUser(contact) && isUserContact(userId)(contact)) {
    return userRoutes.detail(userId);
  }
  return contactRoutes.detail(
    contact?.metadata?.namespace ?? fallback?.namespace ?? '',
    contact?.metadata?.name ?? fallback?.name ?? ''
  );
}
