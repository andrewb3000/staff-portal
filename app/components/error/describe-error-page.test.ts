import { describeErrorPage } from './describe-error-page';
import { AuthorizationError } from '@/utils/errors';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values),
}));

const RAW_DENIAL =
  'offers.billing.miloapis.com is forbidden: User "u" cannot list resource "offers" in API group "billing.miloapis.com" at the cluster scope';

describe('describeErrorPage', () => {
  it('names the product area for a route error response and keeps the raw denial', () => {
    const body = { message: RAW_DENIAL, error: 'AuthorizationError', requestId: 'r1' };

    const page = describeErrorPage(body, 403);

    expect(page.title).toContain('Billing');
    expect(page.detail).toBe(RAW_DENIAL);
    expect(page.requestId).toBe('r1');
  });

  it('advises on access without naming a project', () => {
    const page = describeErrorPage({ message: RAW_DENIAL }, 403);

    expect(page.description).toBe('Ask an administrator for access.');
  });

  it('names the product area for a thrown AuthorizationError', () => {
    const page = describeErrorPage(new AuthorizationError(RAW_DENIAL), undefined);

    expect(page.title).toContain('Billing');
    expect(page.detail).toBe(RAW_DENIAL);
  });

  it('keeps the message of a missing page as its title', () => {
    const body = { message: '404 Not Found', requestId: 'r2' };

    expect(describeErrorPage(body, 404)).toEqual({ title: '404 Not Found', requestId: 'r2' });
  });

  it('keeps the message of a thrown not-found error as its title', () => {
    const error = Object.assign(new Error('Plugin not found'), { statusCode: 404 });

    expect(describeErrorPage(error, undefined).title).toBe('Plugin not found');
  });

  it('keeps the message of a plain Error as its title', () => {
    expect(describeErrorPage(new Error('boom'), undefined).title).toBe('boom');
  });
});
