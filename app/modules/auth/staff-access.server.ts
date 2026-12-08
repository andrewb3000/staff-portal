import { checkStaffMembership, type StaffMembership } from './staff-membership.server';
import { env } from '@/utils/config/env.server';
import { createHash } from 'node:crypto';

/**
 * The one staff-membership lookup for the server. The route middleware on the
 * Milo shell (`require-staff.server`) and the `/api/*` middleware
 * (`server/middleware/auth`) both ask here, each with its own freshness rule:
 *
 * - Pages and route data (`PAGE_STAFF_MAX_AGE_MS`, 0): always a fresh answer
 *   from Milo, so removing someone from the staff group takes effect on their
 *   next page or navigation. Concurrent requests share one lookup.
 * - `/api/*` (`STAFF_MEMBERSHIP_TTL_MS`): may reuse a decision up to 60 s old,
 *   as before this module existed.
 */

/** How long the `/api/*` middleware may reuse a staff-membership decision. */
export const STAFF_MEMBERSHIP_TTL_MS = 60_000;

/** Pages and route data never reuse a decision: revocation applies on the next request. */
export const PAGE_STAFF_MAX_AGE_MS = 0;

/** Upper bound on cached decisions, so the cache can't grow without limit. */
const STAFF_MEMBERSHIP_CACHE_MAX = 1_000;

type StaffDecision = { isStaff: boolean; decidedAt: number };

/** Keyed by a hash of the access token, so each session (and each refresh) has its own entry. */
const staffDecisions = new Map<string, StaffDecision>();

/** Lookups in flight, so concurrent requests for one session share a single call. */
const pendingLookups = new Map<string, Promise<StaffMembership>>();

const sessionKey = (accessToken: string): string =>
  createHash('sha256').update(accessToken).digest('hex');

function rememberDecision(key: string, isStaff: boolean, now: number): void {
  staffDecisions.forEach((entry, k) => {
    if (now - entry.decidedAt >= STAFF_MEMBERSHIP_TTL_MS) staffDecisions.delete(k);
  });
  if (staffDecisions.size >= STAFF_MEMBERSHIP_CACHE_MAX) {
    const oldest = staffDecisions.keys().next().value;
    if (oldest !== undefined) staffDecisions.delete(oldest);
  }
  staffDecisions.set(key, { isStaff, decidedAt: now });
}

async function lookUpAndRemember(key: string, accessToken: string, userId: string) {
  const membership = await checkStaffMembership(accessToken, userId);
  // A rejected token and failed lookups (thrown) are asked again next time.
  if (membership !== 'token-rejected') {
    rememberDecision(key, membership === 'staff', Date.now());
  }
  return membership;
}

/**
 * Staff membership for this session. A remembered decision is used only if it
 * is younger than `maxAgeMs`; otherwise Milo is asked, with one lookup shared by
 * every request that asks meanwhile. Every fresh answer is remembered, so page
 * checks also keep the API's decision current.
 */
export async function staffMembershipForSession(
  accessToken: string,
  userId: string,
  maxAgeMs: number
): Promise<StaffMembership> {
  const key = sessionKey(accessToken);
  const cached = staffDecisions.get(key);
  if (cached && Date.now() - cached.decidedAt < maxAgeMs) {
    return cached.isStaff ? 'staff' : 'not-staff';
  }

  const pending = pendingLookups.get(key);
  if (pending) return pending;

  const lookup = lookUpAndRemember(key, accessToken, userId).finally(() =>
    pendingLookups.delete(key)
  );
  pendingLookups.set(key, lookup);
  return lookup;
}

/**
 * Under Cypress the caller is a CI service account outside the staff group, so
 * the staff check (and the staff user lookup) is skipped. `env.isCypress` is
 * already false in production; the `isProd` check keeps that true here even if
 * someone changes how the flag is read.
 */
export const isStaffCheckSkipped = (): boolean => env.isCypress && !env.isProd;

/** Test hook: forget every cached decision and lookup in flight. */
export function clearStaffMembershipCache(): void {
  staffDecisions.clear();
  pendingLookups.clear();
}
