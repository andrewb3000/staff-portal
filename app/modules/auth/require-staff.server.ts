import {
  isStaffCheckSkipped,
  PAGE_STAFF_MAX_AGE_MS,
  staffMembershipForSession,
} from './staff-access.server';
import { authenticator } from '@/modules/auth';
import { redirectToReauth } from '@/modules/auth/reauth.server';
import { userDetailQuery } from '@/resources/request/server';
import { getLoginUrl, getRedirectToPath } from '@/utils/cookies';
import { createContext, redirect, type MiddlewareFunction } from 'react-router';

/** The signed-in staff session, set by `staffAccessMiddleware` for everything under it. */
export type StaffSession = {
  accessToken: string;
  userId: string;
  /** True under Cypress, where the caller is a CI account with no staff membership or User. */
  isStaffCheckSkipped: boolean;
};

/**
 * Has no default: reading it where `staffAccessMiddleware` didn't run throws,
 * so a route that forgets the gate fails closed.
 */
export const staffSessionContext = createContext<StaffSession>();

/**
 * Staff gate for the private routes, as React Router server middleware on the
 * Milo shell. It runs on every document and `.data` request under the shell,
 * whichever loaders `shouldRevalidate` lets run, so no private route data is
 * returned without a staff check on that same request.
 *
 * Throws redirect Responses for the unauthenticated, invalid-session,
 * rejected-token and non-staff cases. Membership is asked of Milo on every
 * request (`PAGE_STAFF_MAX_AGE_MS`), as the page check always did; concurrent
 * requests of one session share the lookup.
 *
 * `url` is the normalized URL: on client navigations the raw `request` URL
 * carries `.data` and `_routes`.
 */
export const staffAccessMiddleware: MiddlewareFunction<Response> = async (
  { request, url, context },
  next
) => {
  const isAuthenticated = await authenticator.isAuthenticated(request);
  if (!isAuthenticated) {
    throw redirect(getLoginUrl(getRedirectToPath(url.href)));
  }

  // Expired session: restart login and come back to this page. Not /logout,
  // which is for the Sign out button and drops the saved URL.
  const isValid = await authenticator.isValidSession(request);
  if (!isValid) {
    throw await redirectToReauth(request, getRedirectToPath(url.href));
  }

  const session = await authenticator.getSession(request);
  const accessToken = session?.accessToken ?? '';
  const userId = session?.sub ?? '';
  const skipped = isStaffCheckSkipped();

  if (!skipped) {
    // Always a fresh answer: revoking staff access applies on the next request.
    const membership = await staffMembershipForSession(accessToken, userId, PAGE_STAFF_MAX_AGE_MS);
    // The API refused the token although the cookie hasn't expired, so the
    // session is dead: sign in again instead of showing Access Denied.
    if (membership === 'token-rejected') {
      throw await redirectToReauth(request, getRedirectToPath(url.href));
    }
    if (membership === 'not-staff') {
      throw redirect('/error/unauthorized');
    }
  }

  context.set(staffSessionContext, { accessToken, userId, isStaffCheckSkipped: skipped });
  return next();
};

/**
 * The staff user record for display, read with the gated session. Under Cypress
 * there is no User record, so it's null.
 */
export async function getStaffUser(staff: StaffSession) {
  if (staff.isStaffCheckSkipped) return null;
  return userDetailQuery(staff.accessToken, staff.userId);
}
