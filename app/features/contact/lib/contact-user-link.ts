import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';

/**
 * A contact is a "platform user" when it is linked to a User subject; otherwise
 * it is a "prospect". This is the single discriminator the overview uses to pick
 * the badge and to decide whether the user-only summary stats are shown.
 */
export function isPlatformUser(contact?: ComMiloapisNotificationV1Alpha1Contact | null): boolean {
  const subject = contact?.spec?.subject;
  return subject?.kind === 'User' && Boolean(subject?.name);
}

/** Namespace of the notification Contact Milo creates for every platform user. */
export const USER_CONTACT_NAMESPACE = 'milo-system';

/** Name of the notification Contact Milo creates for a platform user. */
export const userContactName = (userId: string): string => `user-${userId}`;

/** A user's linked contacts, with the one the person page reads and writes through. */
export interface LinkedContacts<
  T extends ComMiloapisNotificationV1Alpha1Contact = ComMiloapisNotificationV1Alpha1Contact,
> {
  primaryContact: T | null;
  extraContacts: T[];
}

/** True for Milo's own contact for the user, `milo-system/user-<userId>`. */
export const isUserContact =
  (userId: string) =>
  (contact: ComMiloapisNotificationV1Alpha1Contact): boolean =>
    contact.metadata?.namespace === USER_CONTACT_NAMESPACE &&
    contact.metadata?.name === userContactName(userId);

/** Oldest first; a missing timestamp sorts last. Ties keep their list order. */
const byOldest = (
  a: ComMiloapisNotificationV1Alpha1Contact,
  b: ComMiloapisNotificationV1Alpha1Contact
): number => {
  const at = a.metadata?.creationTimestamp ?? '';
  const bt = b.metadata?.creationTimestamp ?? '';
  if (at === bt) return 0;
  if (!at) return 1;
  if (!bt) return -1;
  return at.localeCompare(bt);
};

/**
 * Picks the primary contact among those linked to a user (`spec.subject.name`):
 * Milo's own `milo-system/user-<userId>` when present, else the oldest linked
 * contact, else none. The rest come back as `extraContacts`, oldest first. Pure.
 */
export function selectLinkedContacts<T extends ComMiloapisNotificationV1Alpha1Contact>(
  userId: string,
  contacts: readonly T[]
): LinkedContacts<T> {
  const sorted: T[] = [...contacts].sort(byOldest);
  const primaryContact: T | null = sorted.find(isUserContact(userId)) ?? sorted[0] ?? null;
  return {
    primaryContact,
    extraContacts: sorted.filter((contact) => contact !== primaryContact),
  };
}
