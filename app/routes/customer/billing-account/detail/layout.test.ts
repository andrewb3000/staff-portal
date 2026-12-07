import { loader } from './layout';
import { authenticator } from '@/modules/auth';
import { billingAccountDetailRequest, orgDetailQuery } from '@/resources/request/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/auth', () => ({ authenticator: { getSession: vi.fn() } }));
vi.mock('@/resources/request/server', () => ({
  billingAccountDetailRequest: vi.fn(),
  orgDetailQuery: vi.fn(),
}));

type LoaderArgs = Parameters<typeof loader>[0];

const ORG = 'acme';
const ACCOUNT = 'acme-billing';

const runLoader = () =>
  loader({
    params: { orgName: ORG, accountName: ACCOUNT },
    request: new Request(`http://localhost/customers/billing-accounts/${ORG}/${ACCOUNT}`),
  } as unknown as LoaderArgs);

// The server API client throws a Response carrying the upstream status.
const failWith = (status: number) =>
  vi.mocked(billingAccountDetailRequest).mockRejectedValue(new Response(null, { status }));

describe('billing account layout loader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticator.getSession).mockResolvedValue({ accessToken: 'token' } as never);
    vi.mocked(orgDetailQuery).mockResolvedValue(undefined as never);
  });

  it.each([404, 403])('shows the not-found state when the account answers %i', async (status) => {
    failWith(status);

    await expect(runLoader()).resolves.toEqual({
      account: null,
      orgName: ORG,
      orgDisplayName: ORG,
    });
  });

  it('sends any other failure to the error page', async () => {
    failWith(500);

    await expect(runLoader()).rejects.toMatchObject({ status: 500 });
  });

  it('sends a request that got no response to the error page', async () => {
    const timeout = new Error('timeout of 30000ms exceeded');
    vi.mocked(billingAccountDetailRequest).mockRejectedValue(timeout);

    await expect(runLoader()).rejects.toBe(timeout);
  });
});
