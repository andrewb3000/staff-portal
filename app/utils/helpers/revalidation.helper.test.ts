import { revalidateOnParamChange } from './revalidation.helper';
import type { ShouldRevalidateFunctionArgs } from 'react-router';
import { describe, expect, it } from 'vitest';

const ORIGIN = 'http://localhost';

function navigation(
  from: string,
  to: string,
  overrides: Partial<ShouldRevalidateFunctionArgs> = {}
): ShouldRevalidateFunctionArgs {
  return {
    currentUrl: new URL(from, ORIGIN),
    nextUrl: new URL(to, ORIGIN),
    currentParams: {},
    nextParams: {},
    defaultShouldRevalidate: true,
    ...overrides,
  } as ShouldRevalidateFunctionArgs;
}

const orgLayout = revalidateOnParamChange(['orgName']);
const shellLayout = revalidateOnParamChange();

describe('revalidateOnParamChange', () => {
  it('skips a tab switch within the same entity', () => {
    const args = navigation(
      '/customers/organizations/acme',
      '/customers/organizations/acme/members',
      {
        currentParams: { orgName: 'acme' },
        nextParams: { orgName: 'acme' },
      }
    );
    expect(orgLayout(args)).toBe(false);
  });

  it('skips a search-param change within the same entity', () => {
    const args = navigation(
      '/customers/organizations/acme/activity',
      '/customers/organizations/acme/activity?project=web',
      { currentParams: { orgName: 'acme' }, nextParams: { orgName: 'acme' } }
    );
    expect(orgLayout(args)).toBe(false);
  });

  it('defers to the default when moving to another entity', () => {
    const args = navigation('/customers/organizations/acme', '/customers/organizations/globex', {
      currentParams: { orgName: 'acme' },
      nextParams: { orgName: 'globex' },
    });
    expect(orgLayout(args)).toBe(true);
  });

  it('defers to the default on an explicit revalidation (same URL)', () => {
    const args = navigation(
      '/customers/organizations/acme/members',
      '/customers/organizations/acme/members',
      {
        currentParams: { orgName: 'acme' },
        nextParams: { orgName: 'acme' },
      }
    );
    expect(orgLayout(args)).toBe(true);
  });

  it('defers to the default after a form submission', () => {
    const args = navigation(
      '/customers/organizations/acme',
      '/customers/organizations/acme/members',
      {
        currentParams: { orgName: 'acme' },
        nextParams: { orgName: 'acme' },
        formMethod: 'POST',
      }
    );
    expect(orgLayout(args)).toBe(true);
  });

  it('defers to the default after an action result', () => {
    const args = navigation(
      '/customers/organizations/acme',
      '/customers/organizations/acme/members',
      {
        currentParams: { orgName: 'acme' },
        nextParams: { orgName: 'acme' },
        actionResult: { ok: true },
      }
    );
    expect(orgLayout(args)).toBe(true);
  });

  it('keeps the default when it is already false', () => {
    const args = navigation('/customers/organizations/acme', '/customers/organizations/globex', {
      currentParams: { orgName: 'acme' },
      nextParams: { orgName: 'globex' },
      defaultShouldRevalidate: false,
    });
    expect(orgLayout(args)).toBe(false);
  });

  it('skips every client navigation for a layout with no params', () => {
    const args = navigation('/customers/organizations/acme', '/customers/users/42', {
      currentParams: { orgName: 'acme' },
      nextParams: { userId: '42' },
    });
    expect(shellLayout(args)).toBe(false);
  });

  it('still lets an explicit revalidation through for a layout with no params', () => {
    const args = navigation('/customers/users/42', '/customers/users/42');
    expect(shellLayout(args)).toBe(true);
  });
});
