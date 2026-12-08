import { getStaffUser, staffAccessMiddleware, staffSessionContext } from './require-staff.server';
import {
  clearStaffMembershipCache,
  STAFF_MEMBERSHIP_TTL_MS,
  staffMembershipForSession,
} from './staff-access.server';
import { authenticator } from '@/modules/auth';
import { redirectToReauth } from '@/modules/auth/reauth.server';
import { userDetailQuery } from '@/resources/request/server';
import { userGroupMembershipsQuery } from '@/resources/request/server/group.request';
import { env } from '@/utils/config/env.server';
import { AuthorizationError } from '@/utils/errors';
import { createStaticHandler, RouterContextProvider, type MiddlewareFunction } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const STAFF_GROUP = 'staff-users';
const TOKEN = 'access-token';
const USER_ID = 'user-123';

vi.mock('@/modules/auth', () => ({
  authenticator: {
    isAuthenticated: vi.fn(),
    isValidSession: vi.fn(),
    getSession: vi.fn(),
  },
}));

vi.mock('@/modules/auth/reauth.server', () => ({
  redirectToReauth: vi.fn(),
}));

vi.mock('@/resources/request/server', () => ({
  userDetailQuery: vi.fn(),
}));

vi.mock('@/resources/request/server/group.request', () => ({
  userGroupMembershipsQuery: vi.fn(),
}));

// A plain copy of the real env, so each test can set the two fields the gate reads.
vi.mock('@/utils/config/env.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/config/env.server')>();
  return { ...actual, env: { ...actual.env } };
});

const isAuthenticated = vi.mocked(authenticator.isAuthenticated);
const isValidSession = vi.mocked(authenticator.isValidSession);
const getSession = vi.mocked(authenticator.getSession);
const reauth = vi.mocked(redirectToReauth);
const memberships = vi.mocked(userGroupMembershipsQuery);
const userDetail = vi.mocked(userDetailQuery);

const membership = (groupName?: string) =>
  ({ spec: groupName ? { groupRef: { name: groupName } } : undefined }) as never;

const user = { metadata: { name: USER_ID } } as never;

/** Runs the gate for `path` like React Router does; returns the context and whether it went on. */
async function gate(path = '/customers/users?tab=all') {
  const url = new URL(path, 'http://localhost:3000');
  const context = new RouterContextProvider();
  const next = vi.fn(async () => new Response('next'));
  const args = { request: new Request(url), url, context, params: {}, pattern: '' };
  const result = await staffAccessMiddleware(args as never, next);
  return { context, next, result };
}

/** Runs the gate for `path` and returns whatever it throws. */
async function thrownBy(path = '/customers/users?tab=all'): Promise<unknown> {
  try {
    await gate(path);
  } catch (error) {
    return error;
  }
  throw new Error('staffAccessMiddleware did not throw');
}

function expectRedirect(thrown: unknown, location: string) {
  expect(thrown).toBeInstanceOf(Response);
  const response = thrown as Response;
  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe(location);
}

describe('staffAccessMiddleware', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearStaffMembershipCache();
    env.isProd = false;
    env.isCypress = false;
    env.staffGroupName = STAFF_GROUP;

    // A signed-in staff user; each test overrides the part it is about.
    isAuthenticated.mockResolvedValue(true);
    isValidSession.mockResolvedValue(true);
    getSession.mockResolvedValue({ accessToken: TOKEN, sub: USER_ID } as never);
    memberships.mockResolvedValue([membership(STAFF_GROUP)]);
    userDetail.mockResolvedValue(user);
  });

  describe('unauthenticated', () => {
    beforeEach(() => isAuthenticated.mockResolvedValue(false));

    it('redirects to /login with the requested path and query as redirectTo', async () => {
      expectRedirect(
        await thrownBy('/customers/users?tab=all'),
        `/login?redirectTo=${encodeURIComponent('/customers/users?tab=all')}`
      );
    });

    it('redirects to a bare /login when the request was for the dashboard', async () => {
      expectRedirect(await thrownBy('/'), '/login');
    });

    it('does not check the session or look anything up', async () => {
      await thrownBy();

      expect(isValidSession).not.toHaveBeenCalled();
      expect(getSession).not.toHaveBeenCalled();
      expect(memberships).not.toHaveBeenCalled();
      expect(userDetail).not.toHaveBeenCalled();
    });
  });

  describe('expired session', () => {
    it('throws the reauth redirect for the requested path', async () => {
      const reauthResponse = new Response(null, {
        status: 302,
        headers: { Location: '/login?redirectTo=%2Fcustomers%2Fusers' },
      });
      isValidSession.mockResolvedValue(false);
      reauth.mockResolvedValue(reauthResponse);

      const thrown = await thrownBy('/customers/users');

      expect(thrown).toBe(reauthResponse);
      expect(reauth).toHaveBeenCalledWith(expect.any(Request), '/customers/users');
      expect(memberships).not.toHaveBeenCalled();
    });
  });

  describe('staff membership', () => {
    it('lets a staff member through and records the staff session', async () => {
      memberships.mockResolvedValue([membership('billing-admins'), membership(STAFF_GROUP)]);

      const { context, next } = await gate('/customers/users');

      expect(next).toHaveBeenCalledOnce();
      expect(context.get(staffSessionContext)).toEqual({
        accessToken: TOKEN,
        userId: USER_ID,
        isStaffCheckSkipped: false,
      });
      expect(memberships).toHaveBeenCalledWith(TOKEN, USER_ID);
      // The user record is display data, read by the shell loader, not the gate.
      expect(userDetail).not.toHaveBeenCalled();
    });

    it('asks Milo again on every request, without reusing a decision', async () => {
      await gate('/customers/users');
      await gate('/customers/organizations');

      expect(memberships).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['has no memberships', []],
      ['is only in other groups', [membership('billing-admins')]],
      ['has a membership without a group reference', [membership()]],
      ['is in a group whose name differs only by case', [membership('Staff-Users')]],
    ])('redirects to /error/unauthorized when the user %s', async (_case, list) => {
      memberships.mockResolvedValue(list);

      expectRedirect(await thrownBy(), '/error/unauthorized');
      expect(userDetail).not.toHaveBeenCalled();
    });

    it('denies everyone when no staff group name is configured', async () => {
      env.staffGroupName = '';
      memberships.mockResolvedValue([membership('billing-admins')]);

      expectRedirect(await thrownBy(), '/error/unauthorized');
    });

    it('looks up memberships with empty credentials when the session is missing', async () => {
      getSession.mockResolvedValue(null as never);
      memberships.mockResolvedValue([]);

      expectRedirect(await thrownBy(), '/error/unauthorized');
      expect(memberships).toHaveBeenCalledWith('', '');
    });
  });

  describe('membership lookup failures', () => {
    it('treats a thrown 403 Response as not staff', async () => {
      memberships.mockRejectedValue(new Response(null, { status: 403 }));

      expectRedirect(await thrownBy(), '/error/unauthorized');
      expect(reauth).not.toHaveBeenCalled();
      expect(userDetail).not.toHaveBeenCalled();
    });

    // Milo refusing the token itself means the session is dead even though its
    // cookie has not expired. Re-auth recovers it; "not staff" would strand the
    // user on Access Denied until they cleared their cookies.
    it('throws the reauth redirect when the API rejects the token with 401', async () => {
      const reauthResponse = new Response(null, {
        status: 302,
        headers: { Location: '/login?redirectTo=%2Fcustomers%2Fusers' },
      });
      reauth.mockResolvedValue(reauthResponse);
      memberships.mockRejectedValue(new Response(null, { status: 401 }));

      const thrown = await thrownBy('/customers/users');

      expect(thrown).toBe(reauthResponse);
      expect(reauth).toHaveBeenCalledWith(expect.any(Request), '/customers/users');
      expect(userDetail).not.toHaveBeenCalled();
    });

    it('rethrows a 500 Response instead of redirecting', async () => {
      const failure = new Response(null, { status: 500 });
      memberships.mockRejectedValue(failure);

      expect(await thrownBy()).toBe(failure);
    });

    it('rethrows a network error instead of redirecting', async () => {
      const failure = new Error('socket hang up');
      memberships.mockRejectedValue(failure);

      expect(await thrownBy()).toBe(failure);
    });

    // The 403 branch only matches a Response. The server request layer has to
    // keep throwing `toResponse()`; a typed error would surface as a failure.
    it('rethrows a 403 that is an AppError rather than a Response', async () => {
      const failure = new AuthorizationError('forbidden');
      memberships.mockRejectedValue(failure);

      expect(await thrownBy()).toBe(failure);
    });
  });

  describe('under Cypress', () => {
    beforeEach(() => {
      env.isCypress = true;
    });

    it('skips the membership check for a valid session', async () => {
      const { context, next } = await gate('/');

      expect(next).toHaveBeenCalledOnce();
      expect(context.get(staffSessionContext).isStaffCheckSkipped).toBe(true);
      expect(memberships).not.toHaveBeenCalled();
    });

    it('still checks membership when the server runs in production', async () => {
      env.isProd = true;
      memberships.mockResolvedValue([]);

      expectRedirect(await thrownBy(), '/error/unauthorized');
    });

    it('still redirects an unauthenticated request to /login', async () => {
      isAuthenticated.mockResolvedValue(false);

      expectRedirect(await thrownBy('/'), '/login');
    });

    it('still restarts login for an expired session', async () => {
      const reauthResponse = new Response(null, { status: 302, headers: { Location: '/login' } });
      isValidSession.mockResolvedValue(false);
      reauth.mockResolvedValue(reauthResponse);

      expect(await thrownBy('/')).toBe(reauthResponse);
    });
  });
});

describe('getStaffUser', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reads the staff user with the gated session', async () => {
    userDetail.mockResolvedValue(user);

    const result = await getStaffUser({
      accessToken: TOKEN,
      userId: USER_ID,
      isStaffCheckSkipped: false,
    });

    expect(result).toBe(user);
    expect(userDetail).toHaveBeenCalledWith(TOKEN, USER_ID);
  });

  it('surfaces a failed user lookup', async () => {
    const failure = new Response(null, { status: 404 });
    userDetail.mockRejectedValue(failure);

    await expect(
      getStaffUser({ accessToken: TOKEN, userId: USER_ID, isStaffCheckSkipped: false })
    ).rejects.toBe(failure);
  });

  it('returns null under Cypress, which has no User record', async () => {
    const result = await getStaffUser({
      accessToken: TOKEN,
      userId: USER_ID,
      isStaffCheckSkipped: true,
    });

    expect(result).toBeNull();
    expect(userDetail).not.toHaveBeenCalled();
  });
});

/**
 * The guarantee the gate exists for, through React Router's own server pipeline:
 * a `.data` request whose shell loader is skipped (`shouldRevalidate` returned
 * false) still runs the gate, and a non-staff caller gets no private data.
 */
describe('staff gate on route-data requests', () => {
  const shellLoader = vi.fn(() => ({ user: 'staff user' }));
  const projectLoader = vi.fn(() => ({ project: 'private project data' }));

  const handler = createStaticHandler([
    {
      id: 'milo-shell',
      path: '/',
      // Route objects take the untyped form; the app's route module types it as server middleware.
      middleware: [staffAccessMiddleware as MiddlewareFunction],
      loader: shellLoader,
      children: [
        { id: 'project-detail', path: 'customers/projects/:projectName', loader: projectLoader },
      ],
    },
  ]);

  /** A client navigation's `.data` request that skips the shell loader. */
  function navigateTo(path: string): Promise<Response> {
    const request = new Request(`http://localhost:3000${path}`);
    return handler.query(request, {
      requestContext: new RouterContextProvider(),
      filterMatchesToLoad: (match) => match.route.id !== 'milo-shell',
      generateMiddlewareResponse: async (query) => {
        const result = await query(request);
        return result instanceof Response ? result : Response.json(result.loaderData);
      },
    }) as Promise<Response>;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    clearStaffMembershipCache();
    env.isCypress = false;
    env.isProd = false;
    env.staffGroupName = STAFF_GROUP;
    isAuthenticated.mockResolvedValue(true);
    isValidSession.mockResolvedValue(true);
    getSession.mockResolvedValue({ accessToken: TOKEN, sub: USER_ID } as never);
    shellLoader.mockReturnValue({ user: 'staff user' });
    projectLoader.mockReturnValue({ project: 'private project data' });
  });

  it('returns the entity data to a staff member without running the shell loader', async () => {
    memberships.mockResolvedValue([membership(STAFF_GROUP)]);

    const res = await navigateTo('/customers/projects/alpha');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ 'project-detail': { project: 'private project data' } });
    expect(shellLoader).not.toHaveBeenCalled();
  });

  it('redirects a non-staff caller before any entity loader runs', async () => {
    memberships.mockResolvedValue([]);

    const res = await navigateTo('/customers/projects/alpha');

    expectRedirect(res, '/error/unauthorized');
    expect(projectLoader).not.toHaveBeenCalled();
  });

  it('denies the very next navigation after staff access is revoked', async () => {
    memberships.mockResolvedValue([membership(STAFF_GROUP)]);
    expect((await navigateTo('/customers/projects/alpha')).status).toBe(200);

    // Removed from the staff group. No cache window: the next navigation denies.
    memberships.mockResolvedValue([]);
    projectLoader.mockClear();

    const res = await navigateTo('/customers/projects/beta');

    expectRedirect(res, '/error/unauthorized');
    expect(projectLoader).not.toHaveBeenCalled();
  });

  it('ignores an allow decision the API still has cached', async () => {
    memberships.mockResolvedValue([membership(STAFF_GROUP)]);
    // The /api/* middleware remembered "staff" for this session moments ago.
    await staffMembershipForSession(TOKEN, USER_ID, STAFF_MEMBERSHIP_TTL_MS);

    memberships.mockResolvedValue([]);
    const res = await navigateTo('/customers/projects/alpha');

    expectRedirect(res, '/error/unauthorized');
    expect(projectLoader).not.toHaveBeenCalled();
  });

  it('sends an unauthenticated navigation to login without running entity loaders', async () => {
    isAuthenticated.mockResolvedValue(false);

    const res = await navigateTo('/customers/projects/alpha');

    expectRedirect(res, `/login?redirectTo=${encodeURIComponent('/customers/projects/alpha')}`);
    expect(projectLoader).not.toHaveBeenCalled();
  });
});
