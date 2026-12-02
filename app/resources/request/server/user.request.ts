import {
  selectLinkedContacts,
  type LinkedContacts,
} from '@/features/contact/lib/contact-user-link';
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

export type UserWithLinkedContacts = LinkedContacts & { user: ComMiloapisIamV1Alpha1User };

/**
 * The user plus the notification contact(s) linked to it, for the user detail
 * layout. `primaryContact` is `milo-system/user-<userId>` when present, else the
 * oldest linked contact, else null (see {@link selectLinkedContacts}).
 */
export const userWithLinkedContactsQuery = async (
  token: string,
  userId: string
): Promise<UserWithLinkedContacts> => {
  const [user, contacts] = await Promise.all([
    userDetailQuery(token, userId),
    userLinkedContactsQuery(token, userId),
  ]);
  return { user, ...selectLinkedContacts(userId, contacts) };
};
