import { isPlatformUser, selectLinkedContacts } from './contact-user-link';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const contact = (
  subject?: NonNullable<ComMiloapisNotificationV1Alpha1Contact['spec']>['subject']
): ComMiloapisNotificationV1Alpha1Contact =>
  ({
    metadata: { name: 'kevin-williams', namespace: 'default' },
    spec: { email: 'k@datum.net', subject },
  }) as ComMiloapisNotificationV1Alpha1Contact;

describe('isPlatformUser', () => {
  it('is true when linked to a User subject with a name', () => {
    expect(
      isPlatformUser(contact({ apiGroup: 'iam.miloapis.com', kind: 'User', name: 'user-123' }))
    ).toBe(true);
  });

  it('is false when the subject is a User but has no name', () => {
    expect(isPlatformUser(contact({ apiGroup: 'iam.miloapis.com', kind: 'User', name: '' }))).toBe(
      false
    );
  });

  it('is false when there is no subject (prospect)', () => {
    expect(isPlatformUser(contact(undefined))).toBe(false);
  });

  it('is false when the subject is not a User', () => {
    expect(
      isPlatformUser(
        contact({ apiGroup: 'iam.miloapis.com', kind: 'Group', name: 'group-1' } as never)
      )
    ).toBe(false);
  });

  it('is false for a null/undefined contact', () => {
    expect(isPlatformUser(undefined)).toBe(false);
    expect(isPlatformUser(null)).toBe(false);
  });
});

describe('selectLinkedContacts', () => {
  const USER_ID = 'user-123';
  const linked = (
    namespace: string,
    name: string,
    creationTimestamp?: string
  ): ComMiloapisNotificationV1Alpha1Contact =>
    ({
      metadata: { name, namespace, creationTimestamp },
      spec: {
        email: 'k@datum.net',
        subject: { apiGroup: 'iam.miloapis.com', kind: 'User', name: USER_ID },
      },
    }) as ComMiloapisNotificationV1Alpha1Contact;

  it('returns no primary and no extras when nothing is linked', () => {
    expect(selectLinkedContacts(USER_ID, [])).toEqual({ primaryContact: null, extraContacts: [] });
  });

  it('makes a single linked contact the primary', () => {
    const only = linked('default', 'kevin-williams', '2026-01-01T00:00:00Z');
    expect(selectLinkedContacts(USER_ID, [only])).toEqual({
      primaryContact: only,
      extraContacts: [],
    });
  });

  it('prefers the milo-system contact over an older prospect contact', () => {
    const prospect = linked('default', 'kevin-williams', '2025-06-01T00:00:00Z');
    const milo = linked('milo-system', `user-${USER_ID}`, '2026-01-01T00:00:00Z');
    expect(selectLinkedContacts(USER_ID, [prospect, milo])).toEqual({
      primaryContact: milo,
      extraContacts: [prospect],
    });
  });

  it('ignores a milo-system contact named for another user', () => {
    const other = linked('milo-system', 'user-someone-else', '2026-01-01T00:00:00Z');
    const prospect = linked('default', 'kevin-williams', '2025-06-01T00:00:00Z');
    expect(selectLinkedContacts(USER_ID, [other, prospect]).primaryContact).toBe(prospect);
  });

  it('picks the oldest of two non-milo-system contacts', () => {
    const newer = linked('default', 'kevin-w', '2026-03-01T00:00:00Z');
    const older = linked('marketing', 'kevin-williams', '2025-06-01T00:00:00Z');
    expect(selectLinkedContacts(USER_ID, [newer, older])).toEqual({
      primaryContact: older,
      extraContacts: [newer],
    });
  });

  it('sorts a contact with no creation timestamp after dated ones', () => {
    const undated = linked('default', 'undated');
    const dated = linked('default', 'dated', '2026-03-01T00:00:00Z');
    expect(selectLinkedContacts(USER_ID, [undated, dated])).toEqual({
      primaryContact: dated,
      extraContacts: [undated],
    });
  });

  it('does not mutate the input list', () => {
    const newer = linked('default', 'b', '2026-03-01T00:00:00Z');
    const older = linked('default', 'a', '2025-06-01T00:00:00Z');
    const input = [newer, older];
    selectLinkedContacts(USER_ID, input);
    expect(input).toEqual([newer, older]);
  });
});
