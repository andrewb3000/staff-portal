import { userWithLinkedContactsQuery } from './user.request';
import { readIamMiloapisComV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import {
  listNotificationMiloapisComV1Alpha1ContactForAllNamespaces,
  type ComMiloapisNotificationV1Alpha1Contact,
} from '@openapi/notification.miloapis.com/v1alpha1';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@openapi/iam.miloapis.com/v1alpha1', () => ({
  readIamMiloapisComV1Alpha1User: vi.fn(),
}));
vi.mock('@openapi/notification.miloapis.com/v1alpha1', () => ({
  listNotificationMiloapisComV1Alpha1ContactForAllNamespaces: vi.fn(),
}));
vi.mock('@/utils/logger', () => ({ logger: { warn: vi.fn() } }));

const USER_ID = 'user-123';
const USER = { metadata: { name: USER_ID }, spec: { email: 'k@datum.net' } };

const readUser = vi.mocked(readIamMiloapisComV1Alpha1User);
const listContacts = vi.mocked(listNotificationMiloapisComV1Alpha1ContactForAllNamespaces);

const contact = (namespace: string, name: string): ComMiloapisNotificationV1Alpha1Contact =>
  ({
    metadata: { name, namespace, creationTimestamp: '2026-01-01T00:00:00Z' },
    spec: { email: 'k@datum.net', subject: { kind: 'User', name: USER_ID } },
  }) as ComMiloapisNotificationV1Alpha1Contact;

const resolveContacts = (items: ComMiloapisNotificationV1Alpha1Contact[]): void => {
  listContacts.mockResolvedValue({ data: { items } } as never);
};

describe('userWithLinkedContactsQuery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readUser.mockResolvedValue({ data: USER } as never);
  });

  it('lists contacts across namespaces by the user they are linked to', async () => {
    resolveContacts([]);
    await userWithLinkedContactsQuery('token', USER_ID);
    expect(listContacts).toHaveBeenCalledWith(
      expect.objectContaining({ query: { fieldSelector: `spec.subject.name=${USER_ID}` } })
    );
  });

  it('reports no linked contact, without an error, when none is linked', async () => {
    resolveContacts([]);
    await expect(userWithLinkedContactsQuery('token', USER_ID)).resolves.toEqual({
      user: USER,
      primaryContact: null,
      extraContacts: [],
      contactsError: false,
    });
  });

  it('reports an error, not "no linked contact", when listing contacts fails', async () => {
    listContacts.mockRejectedValue(new Error('503 Service Unavailable'));
    await expect(userWithLinkedContactsQuery('token', USER_ID)).resolves.toEqual({
      user: USER,
      primaryContact: null,
      extraContacts: [],
      contactsError: true,
    });
  });

  it("picks Milo's contact as primary and returns the rest as extras", async () => {
    const prospect = contact('default', 'kevin');
    const milo = contact('milo-system', `user-${USER_ID}`);
    resolveContacts([prospect, milo]);
    await expect(userWithLinkedContactsQuery('token', USER_ID)).resolves.toEqual({
      user: USER,
      primaryContact: milo,
      extraContacts: [prospect],
      contactsError: false,
    });
  });

  it('still fails when the user itself cannot be read', async () => {
    readUser.mockRejectedValue(new Error('404 Not Found'));
    resolveContacts([]);
    await expect(userWithLinkedContactsQuery('token', USER_ID)).rejects.toThrow('404 Not Found');
  });
});
