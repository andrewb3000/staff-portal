import {
  clearStaffMembershipCache,
  isStaffCheckSkipped,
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
      staffMembershipForSession('token', 'user'),
      staffMembershipForSession('token', 'user'),
      staffMembershipForSession('token', 'user'),
    ]);
    finish('staff');

    expect(await decisions).toEqual(['staff', 'staff', 'staff']);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it('keeps concurrent lookups of different sessions apart', async () => {
    await Promise.all([
      staffMembershipForSession('token-a', 'user-a'),
      staffMembershipForSession('token-b', 'user-b'),
    ]);

    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('lets every waiting request see a failed lookup, then asks again', async () => {
    const failure = new Error('socket hang up');
    lookup.mockRejectedValueOnce(failure);

    const results = await Promise.allSettled([
      staffMembershipForSession('token', 'user'),
      staffMembershipForSession('token', 'user'),
    ]);

    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await staffMembershipForSession('token', 'user')).toBe('staff');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('reuses a decision within the TTL and asks again after it', async () => {
    vi.useFakeTimers();

    await staffMembershipForSession('token', 'user');
    vi.advanceTimersByTime(STAFF_MEMBERSHIP_TTL_MS - 1);
    await staffMembershipForSession('token', 'user');
    expect(lookup).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(2);
    await staffMembershipForSession('token', 'user');
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('does not remember a rejected token', async () => {
    lookup.mockResolvedValueOnce('token-rejected');

    expect(await staffMembershipForSession('token', 'user')).toBe('token-rejected');
    expect(await staffMembershipForSession('token', 'user')).toBe('staff');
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
