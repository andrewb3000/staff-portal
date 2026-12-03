import { loader } from './layout';
import { authenticator } from '@/modules/auth';
import {
  contactDetailQuery,
  userDetailQuery,
  userLinkedContactsQuery,
} from '@/resources/request/server';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/auth', () => ({ authenticator: { getSession: vi.fn() } }));
vi.mock('@/resources/request/server', () => ({
  contactDetailQuery: vi.fn(),
  userDetailQuery: vi.fn(),
  userLinkedContactsQuery: vi.fn(),
}));
vi.mock('@/features/milo', () => ({ DetailShell: () => null }));

type LoaderArgs = Parameters<typeof loader>[0];
type Contact = ComMiloapisNotificationV1Alpha1Contact;

const USER_ID = '402055252913696717';
const linked = (namespace: string, name: string, createdAt: string): Contact => ({
  metadata: { name, namespace, creationTimestamp: createdAt },
  spec: {
    email: `${name}@example.com`,
    subject: { apiGroup: 'iam.miloapis.com', kind: 'User', name: USER_ID },
  },
});

const primary = linked('milo-system', `user-${USER_ID}`, '2026-03-01T00:00:00Z');
const secondary = linked('default', 'contact-second', '2026-01-01T00:00:00Z');
const prospect: Contact = {
  metadata: { name: 'contact-prospect', namespace: 'default' },
  spec: { email: 'p@example.com' },
};

const runLoader = (contact: Contact, tab = '') =>
  loader({
    params: { namespace: contact.metadata?.namespace, contactName: contact.metadata?.name },
    request: new Request(
      `http://localhost/marketing/contacts/${contact.metadata?.namespace}/${contact.metadata?.name}${tab}`
    ),
  } as unknown as LoaderArgs);

/** The redirect a loader threw, or null when it returned. */
const redirectOf = async (result: Promise<unknown>): Promise<string | null> => {
  try {
    await result;
    return null;
  } catch (thrown) {
    if (thrown instanceof Response) return thrown.headers.get('Location');
    throw thrown;
  }
};

describe('contact detail layout loader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticator.getSession).mockResolvedValue({ accessToken: 'token' } as never);
    vi.mocked(userDetailQuery).mockResolvedValue({
      metadata: { name: USER_ID },
      spec: { email: 'ada@example.com', givenName: 'Ada', familyName: 'Lovelace' },
    } as never);
    vi.mocked(userLinkedContactsQuery).mockResolvedValue([primary, secondary]);
  });

  it("sends the user's primary contact to the matching user page tab", async () => {
    vi.mocked(contactDetailQuery).mockResolvedValue(primary);
    expect(await redirectOf(runLoader(primary, '/notes'))).toBe(
      `/customers/users/${USER_ID}/notes`
    );
    expect(await redirectOf(runLoader(primary, '/groups'))).toBe(
      `/customers/users/${USER_ID}/contact-groups`
    );
  });

  it('keeps a secondary contact on its own page, on its Notes and Contact groups tabs', async () => {
    vi.mocked(contactDetailQuery).mockResolvedValue(secondary);
    for (const tab of ['', '/notes', '/groups']) {
      const data = await runLoader(secondary, tab);
      expect(data).toMatchObject({ contact: secondary, role: 'secondary' });
      expect(data.user?.metadata?.name).toBe(USER_ID);
    }
    expect(userLinkedContactsQuery).toHaveBeenCalledWith('token', USER_ID);
  });

  it('keeps a secondary contact on its own page when listing the linked contacts fails', async () => {
    vi.mocked(contactDetailQuery).mockResolvedValue(secondary);
    vi.mocked(userLinkedContactsQuery).mockRejectedValue(new Error('boom'));
    expect(await runLoader(secondary, '/notes')).toMatchObject({ role: 'secondary' });
  });

  it('renders a prospect without looking up a user', async () => {
    vi.mocked(contactDetailQuery).mockResolvedValue(prospect);
    expect(await runLoader(prospect, '/notes')).toMatchObject({
      contact: prospect,
      user: undefined,
      role: 'prospect',
    });
    expect(userLinkedContactsQuery).not.toHaveBeenCalled();
    expect(userDetailQuery).not.toHaveBeenCalled();
  });
});
