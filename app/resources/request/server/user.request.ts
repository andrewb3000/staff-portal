import {
  selectLinkedContacts,
  type LinkedContacts,
} from '@/features/contact/lib/contact-user-link';
import { logger } from '@/utils/logger';
import {
  readIamMiloapisComV1Alpha1User,
  type ComMiloapisIamV1Alpha1User,
} from '@openapi/iam.miloapis.com/v1alpha1';
import {
  listNotificationMiloapisComV1Alpha1ContactForAllNamespaces,
  type ComMiloapisNotificationV1Alpha1Contact,
} from '@openapi/notification.miloapis.com/v1alpha1';
import { UnwrapProxyResponse } from '@openapi/shared/core/types.gen';

export const userDetailQuery = async (token: string, userId: string) => {
  const response = await readIamMiloapisComV1Alpha1User({
    path: {
      name: userId,
    },
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return response.data as UnwrapProxyResponse<typeof response.data>;
};

/** Notification contacts in any namespace whose subject is the given user. */
export const userLinkedContactsQuery = async (
  token: string,
  userId: string
): Promise<ComMiloapisNotificationV1Alpha1Contact[]> => {
  const response = await listNotificationMiloapisComV1Alpha1ContactForAllNamespaces({
    query: {
      fieldSelector: `spec.subject.name=${userId}`,
    },
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = response.data as unknown as UnwrapProxyResponse<typeof response.data>;
  return data?.items ?? [];
};

export type UserWithLinkedContacts = LinkedContacts & {
  user: ComMiloapisIamV1Alpha1User;
  /**
   * True when listing the linked contacts failed. `primaryContact` is then null
   * for lack of an answer, not because none is linked, so the page shows an error
   * for the contact-backed parts rather than "No linked contact".
   */
  contactsError: boolean;
};

/**
 * The user plus the notification contact(s) linked to it, for the user detail
 * layout. `primaryContact` is `milo-system/user-<userId>` when present, else the
 * oldest linked contact, else null (see {@link selectLinkedContacts}). A failed
 * user read throws as before; a failed contact list does not, and sets
 * `contactsError` instead, so the account half of the page still renders.
 */
export const userWithLinkedContactsQuery = async (
  token: string,
  userId: string
): Promise<UserWithLinkedContacts> => {
  const [user, contacts] = await Promise.all([
    userDetailQuery(token, userId),
    userLinkedContactsQuery(token, userId).then(
      (items): ComMiloapisNotificationV1Alpha1Contact[] | null => items,
      (error: unknown): null => {
        logger.warn('Could not list the contacts linked to a user', { userId, error });
        return null;
      }
    ),
  ]);
  return contacts === null
    ? { user, primaryContact: null, extraContacts: [], contactsError: true }
    : { user, ...selectLinkedContacts(userId, contacts), contactsError: false };
};
