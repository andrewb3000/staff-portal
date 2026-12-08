import { middleware } from './milo.layout';
import { staffAccessMiddleware } from '@/modules/auth/require-staff.server';
import { describe, expect, it } from 'vitest';

// The shell's loader is skipped on client navigations (`shouldRevalidate`), so
// the staff gate has to live in its middleware, which React Router runs on every
// document and `.data` request under the shell.
describe('Milo shell', () => {
  it('gates every request under it with the staff middleware', () => {
    expect(middleware).toContain(staffAccessMiddleware);
  });
});
