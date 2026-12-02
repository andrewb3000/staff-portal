import { handle, loader } from './layout';
import { authenticator } from '@/modules/auth';
import {
  userWithLinkedContactsQuery,
  type UserWithLinkedContacts,
} from '@/resources/request/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/auth', () => ({ authenticator: { getSession: vi.fn() } }));
vi.mock('@/resources/request/server', () => ({ userWithLinkedContactsQuery: vi.fn() }));
vi.mock('@/features/milo', () => ({ DetailShell: () => null }));
vi.mock('@/components/user-avatar', () => ({ UserAvatar: () => null }));

type LoaderArgs = Parameters<typeof loader>[0];

const USER_ID = 'user-123';
const USER: UserWithLinkedContacts['user'] = {
  metadata: { name: USER_ID },
  spec: { email: 'k@datum.net', givenName: 'Kev', familyName: 'W' },
};

const runLoader = () =>
  loader({
    params: { userId: USER_ID },
    request: new Request(`http://localhost/customers/users/${USER_ID}`),
  } as unknown as LoaderArgs);

describe('user detail layout loader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticator.getSession).mockResolvedValue({ accessToken: 'token' } as never);
  });

  it('loads the user and linked contacts with the session token', async () => {
    vi.mocked(userWithLinkedContactsQuery).mockResolvedValue({
      user: USER,
      primaryContact: null,
      extraContacts: [],
      contactsError: false,
    });
    await runLoader();
    expect(userWithLinkedContactsQuery).toHaveBeenCalledWith('token', USER_ID);
  });

  it('passes "no linked contact" and "contacts failed" through as distinct states', async () => {
    const none: UserWithLinkedContacts = {
      user: USER,
      primaryContact: null,
      extraContacts: [],
      contactsError: false,
    };
    const failed: UserWithLinkedContacts = { ...none, contactsError: true };

    vi.mocked(userWithLinkedContactsQuery).mockResolvedValueOnce(none);
    await expect(runLoader()).resolves.toEqual(none);

    vi.mocked(userWithLinkedContactsQuery).mockResolvedValueOnce(failed);
    await expect(runLoader()).resolves.toEqual(failed);
  });
});

describe('user detail tab rail', () => {
  const data: UserWithLinkedContacts = {
    user: USER,
    primaryContact: null,
    extraContacts: [],
    contactsError: false,
  };
  const items = handle.entityNav(data, { userId: USER_ID }).groups[0].items;

  it('lists the tabs in order', () => {
    expect(items.map((item) => item.label)).toEqual([
      'Overview',
      'Account & Risk',
      'Organizations',
      'Notes',
      'Contact Groups',
      'Email Activity',
      'Audit Logs',
    ]);
  });

  it('lets only the default tab claim the bare user URL', () => {
    const claiming = items.filter((item) =>
      [item.match ?? []].flat().includes(`/customers/users/${USER_ID}`)
    );
    expect(claiming.map((item) => item.label)).toEqual(['Account & Risk']);
  });
});
