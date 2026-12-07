import { linguiServer } from './lingui.server';
import { createCookie } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

// The real cookie is signed with server env secrets; an unsigned one reads the same way.
vi.mock('@/utils/cookies', async () => {
  const { createCookie: create } = await import('react-router');
  return { localeCookie: create('lng', { path: '/' }) };
});

const APP_URL = 'https://staff.example.test/';

describe('linguiServer.getLocale', () => {
  it('renders English for a browser that prefers French', async () => {
    const request = new Request(APP_URL, { headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' } });

    await expect(linguiServer.getLocale(request)).resolves.toBe('en');
  });

  it('renders English for a locale cookie saved as French', async () => {
    const cookie = await createCookie('lng', { path: '/' }).serialize('fr');
    const request = new Request(APP_URL, { headers: { Cookie: cookie } });

    await expect(linguiServer.getLocale(request)).resolves.toBe('en');
  });
});
