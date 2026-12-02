import {
  contactPageHref,
  contactTabFromPath,
  contactUserRedirect,
  userTabHref,
  type ContactTab,
} from './contact-routing';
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

describe('contactUserRedirect', () => {
  it('sends a user contact to the matching user tab', () => {
    expect(contactUserRedirect(userContact, base)).toBe(
      '/customers/users/402055252913696717/overview'
    );
    expect(contactUserRedirect(userContact, `${base}/notes`)).toBe(
      '/customers/users/402055252913696717/notes'
    );
    expect(contactUserRedirect(userContact, `${base}/groups`)).toBe(
      '/customers/users/402055252913696717/contact-groups'
    );
    expect(contactUserRedirect(userContact, `${base}/emails`)).toBe(
      '/customers/users/402055252913696717/email-activity'
    );
    expect(contactUserRedirect(userContact, `${base}/activity`)).toBe(
      '/customers/users/402055252913696717/overview'
    );
  });

  it('leaves a prospect on the contact page', () => {
    expect(
      contactUserRedirect(prospect, '/marketing/contacts/default/contact-2hfjd/notes')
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
    expect(contactUserRedirect(group, base)).toBeNull();
    expect(contactUserRedirect(unnamed, base)).toBeNull();
  });

  it('does nothing without a contact', () => {
    expect(contactUserRedirect(undefined, base)).toBeNull();
    expect(contactUserRedirect(null, base)).toBeNull();
  });
});

describe('contactPageHref', () => {
  it('links a platform user to the user page', () => {
    expect(contactPageHref(userContact)).toBe('/customers/users/402055252913696717');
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
