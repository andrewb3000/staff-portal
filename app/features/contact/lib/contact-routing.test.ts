import {
  contactPageHref,
  contactTabFromPath,
  contactUserRedirect,
  linkedContactRole,
  userTabHref,
  type ContactTab,
} from './contact-routing';
import { selectLinkedContacts } from './contact-user-link';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { describe, expect, it } from 'vitest';

const userContact = {
  metadata: { name: 'user-402055252913696717', namespace: 'milo-system' },
  spec: {
    email: 'a@example.com',
    subject: { apiGroup: 'iam.miloapis.com', kind: 'User', name: '402055252913696717' },
  },
} as ComMiloapisNotificationV1Alpha1Contact;

const prospect = {
  metadata: { name: 'contact-2hfjd', namespace: 'default' },
  spec: { email: 'b@example.com' },
} as ComMiloapisNotificationV1Alpha1Contact;

const base = '/marketing/contacts/milo-system/user-402055252913696717';

describe('contactTabFromPath', () => {
  it.each<[string, ContactTab]>([
    [base, 'overview'],
    [`${base}/`, 'overview'],
    [`${base}/notes`, 'notes'],
    [`${base}/groups`, 'groups'],
    [`${base}/emails`, 'emails'],
    [`${base}/activity`, 'activity'],
    [`${base}/notes.data`, 'notes'],
    [`${base}.data`, 'overview'],
    [`${base}/unknown`, 'overview'],
    ['/somewhere/else', 'overview'],
  ])('%s is %s', (pathname, tab) => {
    expect(contactTabFromPath(pathname, 'milo-system', 'user-402055252913696717')).toBe(tab);
  });
});

describe('userTabHref', () => {
  it.each<[ContactTab, string]>([
    ['overview', '/customers/users/42/overview'],
    ['notes', '/customers/users/42/notes'],
    ['groups', '/customers/users/42/contact-groups'],
    ['emails', '/customers/users/42/email-activity'],
    ['activity', '/customers/users/42/overview'],
  ])('%s goes to %s', (tab, href) => {
    expect(userTabHref('42', tab)).toBe(href);
  });
});

const USER_ID = '402055252913696717';
const linked = (namespace: string, name: string, createdAt: string) =>
  ({
    metadata: { name, namespace, creationTimestamp: createdAt },
    spec: {
      email: `${name}@example.com`,
      subject: { apiGroup: 'iam.miloapis.com', kind: 'User', name: USER_ID },
    },
  }) as ComMiloapisNotificationV1Alpha1Contact;

const miloContact = {
  ...userContact,
  metadata: { ...userContact.metadata, creationTimestamp: '2026-03-01T00:00:00Z' },
} as ComMiloapisNotificationV1Alpha1Contact;
const older = linked('default', 'contact-older', '2026-01-01T00:00:00Z');
const newer = linked('default', 'contact-newer', '2026-02-01T00:00:00Z');

describe('linkedContactRole', () => {
  it("makes Milo's own contact for the user the primary, even when others are older", () => {
    expect(linkedContactRole(miloContact, [older, miloContact, newer])).toBe('primary');
  });

  it("makes every other contact secondary when Milo's own contact exists", () => {
    expect(linkedContactRole(older, [older, miloContact, newer])).toBe('secondary');
    expect(linkedContactRole(newer, [older, miloContact, newer])).toBe('secondary');
  });

  it("makes the oldest the primary when Milo's own contact is missing", () => {
    expect(linkedContactRole(older, [newer, older])).toBe('primary');
    expect(linkedContactRole(newer, [newer, older])).toBe('secondary');
  });

  it("agrees with selectLinkedContacts, the user page's choice", () => {
    const contacts = [newer, older];
    const { primaryContact, extraContacts } = selectLinkedContacts(USER_ID, contacts);
    expect(linkedContactRole(primaryContact, contacts)).toBe('primary');
    extraContacts.forEach((c) => expect(linkedContactRole(c, contacts)).toBe('secondary'));
  });

  it('counts the contact itself when the list does not include it', () => {
    expect(linkedContactRole(older, [newer])).toBe('primary');
    expect(linkedContactRole(newer, [older])).toBe('secondary');
  });

  it("knows only Milo's own contact is primary when the list failed", () => {
    expect(linkedContactRole(userContact, null)).toBe('primary');
    expect(linkedContactRole(older, null)).toBe('secondary');
  });

  it('is prospect without a User subject', () => {
    expect(linkedContactRole(prospect, [])).toBe('prospect');
    expect(linkedContactRole(undefined, null)).toBe('prospect');
  });
});

describe('contactUserRedirect', () => {
  const all = [older, userContact, newer];

  it('sends the primary contact to the matching user tab', () => {
    expect(contactUserRedirect(userContact, base, all)).toBe(
      '/customers/users/402055252913696717/overview'
    );
    expect(contactUserRedirect(userContact, `${base}/notes`, all)).toBe(
      '/customers/users/402055252913696717/notes'
    );
    expect(contactUserRedirect(userContact, `${base}/groups`, all)).toBe(
      '/customers/users/402055252913696717/contact-groups'
    );
    expect(contactUserRedirect(userContact, `${base}/emails`, all)).toBe(
      '/customers/users/402055252913696717/email-activity'
    );
    expect(contactUserRedirect(userContact, `${base}/activity`, all)).toBe(
      '/customers/users/402055252913696717/overview'
    );
  });

  it('sends an oldest-linked primary to the user page too', () => {
    expect(
      contactUserRedirect(older, '/marketing/contacts/default/contact-older/notes', [newer, older])
    ).toBe('/customers/users/402055252913696717/notes');
  });

  it('leaves a secondary contact on its own page, on every tab', () => {
    const secondaryBase = '/marketing/contacts/default/contact-newer';
    ['', '/notes', '/groups', '/emails', '/activity'].forEach((tab) => {
      expect(contactUserRedirect(newer, `${secondaryBase}${tab}`, all)).toBeNull();
      expect(contactUserRedirect(newer, `${secondaryBase}${tab}`, null)).toBeNull();
    });
  });

  it('leaves a prospect on the contact page', () => {
    expect(
      contactUserRedirect(prospect, '/marketing/contacts/default/contact-2hfjd/notes', null)
    ).toBeNull();
  });

  it('leaves a contact whose subject is not a User, or has no name', () => {
    const group = {
      ...userContact,
      spec: { ...userContact.spec, subject: { kind: 'Group', name: 'g' } },
    } as never;
    const unnamed = {
      ...userContact,
      spec: { ...userContact.spec, subject: { kind: 'User', name: '' } },
    } as never;
    expect(contactUserRedirect(group, base, null)).toBeNull();
    expect(contactUserRedirect(unnamed, base, null)).toBeNull();
  });

  it('does nothing without a contact', () => {
    expect(contactUserRedirect(undefined, base, null)).toBeNull();
    expect(contactUserRedirect(null, base, null)).toBeNull();
  });
});

describe('contactPageHref', () => {
  it("links Milo's own contact for a user to the user page", () => {
    expect(contactPageHref(userContact)).toBe('/customers/users/402055252913696717');
  });

  it('links any other linked contact to its own contact page', () => {
    expect(contactPageHref(newer)).toBe('/marketing/contacts/default/contact-newer');
    expect(contactPageHref(older)).toBe('/marketing/contacts/default/contact-older');
  });

  it('links a prospect to the contact page', () => {
    expect(contactPageHref(prospect)).toBe('/marketing/contacts/default/contact-2hfjd');
  });

  it('falls back to the reference when the contact is not loaded', () => {
    expect(contactPageHref(undefined, { namespace: 'default', name: 'contact-x' })).toBe(
      '/marketing/contacts/default/contact-x'
    );
  });
});
