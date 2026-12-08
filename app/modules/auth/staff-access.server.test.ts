import {
  clearStaffMembershipCache,
  isStaffCheckSkipped,
  PAGE_STAFF_MAX_AGE_MS,
  STAFF_MEMBERSHIP_TTL_MS,
  staffMembershipForSession,
} from './staff-access.server';
import { checkStaffMembership } from './staff-membership.server';
import { env } from '@/utils/config/env.server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./staff-membership.server', () => ({ checkStaffMembership: vi.fn() }));
vi.mock('@/utils/config/env.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/config/env.server')>();
  return { ...actual, env: { ...actual.env } };
});

const lookup = vi.mocked(checkStaffMembership);

describe('staffMembershipForSession', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    clearStaffMembershipCache();
    lookup.mockResolvedValue('staff');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares one lookup between concurrent requests of the same session', async () => {
    let finish: (value: 'staff') => void = () => {};
    lookup.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    const decisions = Promise.all([
      staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS),
      staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS),
      staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS),
    ]);
    finish('staff');

    expect(await decisions).toEqual(['staff', 'staff', 'staff']);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it('keeps concurrent lookups of different sessions apart', async () => {
    await Promise.all([
      staffMembershipForSession('token-a', 'user-a', STAFF_MEMBERSHIP_TTL_MS),
      staffMembershipForSession('token-b', 'user-b', STAFF_MEMBERSHIP_TTL_MS),
    ]);

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('lets every waiting request see a failed lookup, then asks again', async () => {
    const failure = new Error('socket hang up');
    lookup.mockRejectedValueOnce(failure);

    const results = await Promise.allSettled([
      staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS),
      staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS),
    ]);

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS)).toBe('staff');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('reuses a decision within the TTL and asks again after it', async () => {
    vi.useFakeTimers();

    await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS);
    vi.advanceTimersByTime(STAFF_MEMBERSHIP_TTL_MS - 1);
    await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS);
    expect(lookup).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(2);
    await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('always asks Milo for a page check, even with a fresh decision remembered', async () => {
    await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS);
    lookup.mockResolvedValue('not-staff');

    expect(await staffMembershipForSession('token', 'user', PAGE_STAFF_MAX_AGE_MS)).toBe(
      'not-staff'
    );
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('shares one lookup between concurrent page checks', async () => {
    let finish: (value: 'staff') => void = () => {};
    lookup.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    const decisions = Promise.all([
      staffMembershipForSession('token', 'user', PAGE_STAFF_MAX_AGE_MS),
      staffMembershipForSession('token', 'user', PAGE_STAFF_MAX_AGE_MS),
    ]);
    finish('staff');

    expect(await decisions).toEqual(['staff', 'staff']);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it("keeps the API's decision current with each page check", async () => {
    await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS);
    lookup.mockResolvedValue('not-staff');
    await staffMembershipForSession('token', 'user', PAGE_STAFF_MAX_AGE_MS);

    expect(await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS)).toBe(
      'not-staff'
    );
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('does not remember a rejected token', async () => {
    lookup.mockResolvedValueOnce('token-rejected');

    expect(await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS)).toBe(
      'token-rejected'
    );
    expect(await staffMembershipForSession('token', 'user', STAFF_MEMBERSHIP_TTL_MS)).toBe('staff');
  });
});

describe('isStaffCheckSkipped', () => {
  it.each([
    [true, false, true],
    [true, true, false],
    [false, false, false],
  ])('isCypress=%s isProd=%s → %s', (isCypress, isProd, expected) => {
    env.isCypress = isCypress;
    env.isProd = isProd;

    expect(isStaffCheckSkipped()).toBe(expected);
  });
});
