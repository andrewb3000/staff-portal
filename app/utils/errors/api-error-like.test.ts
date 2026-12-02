import { toApiErrorLike } from './api-error-like';
import { API_GROUP_LABELS } from './api-group-labels';
import { describeApiError } from '@datum-cloud/datum-ui/error-content';
import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';

const FORBIDDEN_TEXT =
  'offers.billing.miloapis.com "x" is forbidden: User "u" cannot create resource "offers" in API group "billing.miloapis.com" at the cluster scope';

const failed = (status: number, data: unknown) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    String(status),
    { headers: new AxiosHeaders() },
    undefined,
    {
      status,
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data,
    }
  );

const forbiddenBilling = () =>
  failed(403, {
    kind: 'Status',
    message: FORBIDDEN_TEXT,
    reason: 'Forbidden',
    details: { group: 'billing.miloapis.com', kind: 'offers' },
    code: 403,
  });

describe('toApiErrorLike', () => {
  it('reads a K8s Status body', () => {
    const like = toApiErrorLike(forbiddenBilling());

    expect(like).toMatchObject({
      status: 403,
      reason: 'Forbidden',
      originalMessage: FORBIDDEN_TEXT,
      details: { group: 'billing.miloapis.com' },
    });
  });

  it('humanizes a K8s message and keeps the server text', () => {
    const text = 'admission webhook "v.kb.io" denied the request: spec.quantity: Invalid value';

    const like = toApiErrorLike(failed(422, { kind: 'Status', message: text, reason: 'Invalid' }));

    expect(like).toMatchObject({ message: 'Invalid value', originalMessage: text });
  });

  it('ignores a web page body', () => {
    const like = toApiErrorLike(failed(502, '<html><body>Bad Gateway</body></html>'));

    expect(like).toMatchObject({ message: 'Request failed with status code 502', status: 502 });
  });

  it('reads a staff-portal { error } body', () => {
    const like = toApiErrorLike(failed(400, { error: 'Offer has no prices', requestId: 'r1' }));

    expect(like).toEqual({ message: 'Offer has no prices', status: 400, requestId: 'r1' });
  });

  it('keeps a { cause } body as the last-resort message', () => {
    const like = toApiErrorLike(failed(409, { cause: 'Offer is archived' }));

    expect(like).toEqual({ message: 'Offer is archived', status: 409 });
  });

  it('keeps a { reason } body as the last-resort message', () => {
    const like = toApiErrorLike(failed(422, { reason: 'Quota exceeded' }));

    expect(like).toEqual({ message: 'Quota exceeded', status: 422, reason: 'Quota exceeded' });
  });

  it('prefers a body message over its cause', () => {
    const like = toApiErrorLike(
      failed(409, { message: 'Offer locked', cause: 'Offer is archived' })
    );

    expect(like).toMatchObject({ message: 'Offer locked' });
  });

  it('falls back to the axios message for a network error', () => {
    const like = toApiErrorLike(new AxiosError('Network Error', 'ERR_NETWORK'));

    expect(like).toMatchObject({ message: 'Network Error' });
    expect((like as { status?: number }).status).toBeUndefined();
  });

  it('passes other errors through', () => {
    const error = new Error('x');

    expect(toApiErrorLike(error)).toBe(error);
  });

  it('names the product area for a labelled group', () => {
    const { title } = describeApiError(toApiErrorLike(forbiddenBilling()), {
      apiGroupLabels: API_GROUP_LABELS,
    });

    expect(title).toContain('Billing');
  });
});
