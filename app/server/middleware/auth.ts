import { assertSameOrigin } from './same-origin';
import { authenticator } from '@/modules/auth';
import {
  isStaffCheckSkipped,
  STAFF_MEMBERSHIP_TTL_MS,
  staffMembershipForSession,
} from '@/modules/auth/staff-access.server';
import { EnvVariables } from '@/server/iface';
import { logApiError } from '@/server/logger';
import { createErrorResponse } from '@/server/response';
import { AuthenticationError, AuthorizationError } from '@/utils/errors';
import { createRequestLogger } from '@/utils/logger';
import { Context, Next } from 'hono';
import { createMiddleware } from 'hono/factory';

/**
 * Hono middleware for authentication
 * Validates user authentication and staff-group membership, then sets the
 * access token in context. A signed-in user outside the staff group gets 403,
 * and so does a state-changing request from another origin.
 */
export function authMiddleware() {
  return createMiddleware(async (c: Context<{ Variables: EnvVariables }>, next: Next) => {
    const startTime = performance.now();
    const reqLogger = createRequestLogger(c);
    const reqId = c.get('requestId');

    // Get cookies from the request
    const cookieHeader = c.req.header('Cookie');

    // Create a Request object from Hono context to use with existing auth utilities
    const request = new Request(c.req.url, {
      method: c.req.method,
      headers: {
        Cookie: cookieHeader || '',
        ...c.req.header(),
      },
    });

    try {
      // The session cookie rides along on cross-site requests, so a
      // state-changing call must come from our own origin.
      assertSameOrigin(request, reqId);

      // Check if user is authenticated
      const isAuthenticated = await authenticator.isAuthenticated(request);
      if (!isAuthenticated) {
        throw new AuthenticationError('Authentication required', reqId);
      }

      // An expired session (no refresh token, or the refresh failed) gets the
      // same answer as on pages: a 401 AUTH_ERROR, which the axios client turns
      // into a re-auth, like `staffAccessMiddleware`'s redirect.
      const isValid = await authenticator.isValidSession(request);
      if (!isValid) {
        throw new AuthenticationError('Session expired', reqId);
      }

      // Get the session with access token
      const session = await authenticator.getSession(request);
      if (!session?.accessToken) {
        throw new AuthenticationError('No access token available', reqId);
      }

      // Same membership lookup and Cypress rule as the route middleware on the
      // Milo shell (`staffAccessMiddleware`).
      if (!isStaffCheckSkipped()) {
        // The API may reuse a decision for up to 60 s, as it always has.
        const membership = await staffMembershipForSession(
          session.accessToken,
          session.sub,
          STAFF_MEMBERSHIP_TTL_MS
        );
        // A 401 AUTH_ERROR makes the axios client re-authenticate; a 403 would
        // leave a staff user with a dead token stuck on "Staff access required".
        if (membership === 'token-rejected') {
          throw new AuthenticationError('Session token rejected', reqId);
        }
        if (membership === 'not-staff') {
          throw new AuthorizationError('Staff access required', reqId);
        }
      }

      c.set('token', session.accessToken);
      c.set('userId', session.sub);

      await next();
    } catch (error) {
      const duration = Math.round(performance.now() - startTime);

      // Use typed error logging
      await logApiError(reqLogger, error, {
        path: c.req.path,
        method: c.req.method,
        duration,
        userAgent: c.req.header('User-Agent'),
        ip:
          c.req.header('x-forwarded-for') ||
          c.req.header('x-real-ip') ||
          c.req.header('x-client-ip') ||
          c.req.header('cf-connecting-ip') ||
          c.req.header('x-forwarded') ||
          'unknown',
      });

      // Handle any authentication errors or unexpected errors
      const { response, status } = await createErrorResponse(reqId, error, c.req.path);
      return c.json(response, status as any);
    }
  });
}

export const getToken = (c: Context<{ Variables: EnvVariables }>) => {
  return c.get('token') as string;
};

export const getUserId = (c: Context<{ Variables: EnvVariables }>) => {
  return c.get('userId') as string;
};
